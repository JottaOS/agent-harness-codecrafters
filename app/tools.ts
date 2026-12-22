import { exec } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { LSPClient } from "./lsp_client";
import { getSkillsWithArgs, runSkill } from "./skills";
import type { LLMContext, LOC, LSPOperation, Notification, Tool } from "./types";

let lspClient: LSPClient | null = null;

// records uri + version
const openedFiles = new Map<string, number>();

export function setLSPClient(client: LSPClient | null) {
  lspClient = client;
}

const getAbsPathAndUri = (relativePath: string) => {
  const absolutePath = path.resolve(process.cwd(), relativePath);
  const uri = pathToFileURL(absolutePath).href;

  return { absolutePath, uri };
};

const openFileLSP = async (client: LSPClient, filePath: string) => {
  const { absolutePath, uri } = getAbsPathAndUri(filePath);
  if (!openedFiles.has(uri)) {
    await client.notify("textDocument/didOpen", {
      textDocument: {
        uri,
        languageId: client.extensionToLanguage[path.extname(absolutePath)],
        version: 1,
        text: await readFile(absolutePath, "utf8"),
      },
    });
    openedFiles.set(uri, 1);
  }
};

let cursor = 0;
// uri -> formatted diagnostics: latest accepted report, and what the model last saw
const currentDiagnostics = new Map<string, string[]>();
const shownDiagnostics = new Map<string, string[]>();

export const collectNewDiagnostics = async (): Promise<string> => {
  if (!lspClient) return "";

  const batch = (await lspClient.notifications(cursor)) as Notification;
  cursor = batch.cursor;

  for (const { method, params } of batch.notifications) {
    if (method !== "textDocument/publishDiagnostics") continue;
    const { uri, version, diagnostics } = params;
    // skip old reports
    if (version != null && version !== openedFiles.get(uri)) continue;

    currentDiagnostics.set(
      uri,
      diagnostics.map(
        ({ range: { start }, message }) =>
          `  [Line ${start.line + 1}:${start.character + 1}] ${message}`,
      ),
    );
  }

  let output = "";
  for (const [uri, lines] of currentDiagnostics) {
    const fresh = lines.filter((line) => !shownDiagnostics.get(uri)?.includes(line));
    shownDiagnostics.set(uri, lines);
    if (fresh.length) {
      output += `\n\n${path.relative(process.cwd(), fileURLToPath(uri))}:\n${fresh.join("\n")}`;
    }
  }

  return (
    output &&
    `\n\n<new-diagnostics>The following new diagnostic issues were detected:${output}</new-diagnostics>`
  );
};

const read: Tool = {
  definition: {
    type: "function",
    function: {
      name: "Read",
      description: "Read and return the contents of a file",
      parameters: {
        type: "object",
        properties: {
          file_path: {
            type: "string",
            description: "The path to the file to read",
          },
        },
        required: ["file_path"],
      },
    },
  },
  run: ({ file_path }: { file_path: string }) => readFile(file_path, "utf-8"),
};

const write: Tool = {
  definition: {
    type: "function",
    function: {
      name: "Write",
      description:
        "Write content to a file. Later tool results may include <new-diagnostics>: type errors caused by your edits, possibly in other files. Use them to repair your changes.",
      parameters: {
        type: "object",
        required: ["file_path", "content"],
        properties: {
          file_path: {
            type: "string",
            description: "The path of the file to write to",
          },
          content: {
            type: "string",
            description: "The content to write to the file",
          },
        },
      },
    },
  },
  run: async ({ file_path, content }: { file_path: string; content: string }) => {
    await writeFile(file_path, content);
    if (!lspClient) return "written";

    const { uri } = getAbsPathAndUri(file_path);
    const version = openedFiles.get(uri);

    if (version !== undefined) {
      await lspClient.notify("textDocument/didChange", {
        textDocument: {
          uri,
          version: version + 1,
        },
        contentChanges: [{ text: content }],
      });

      openedFiles.set(uri, version + 1);
    } else if (lspClient.extensionToLanguage[path.extname(file_path)]) {
      await openFileLSP(lspClient, file_path);
    }

    return "written";
  },
};

const bash: Tool = {
  definition: {
    type: "function",
    function: {
      name: "Bash",
      description: "Execute a shell command",
      parameters: {
        type: "object",
        required: ["command"],
        properties: {
          command: {
            type: "string",
            description: "The command to execute",
          },
        },
      },
    },
  },
  run: async ({ command }: { command: string }) =>
    new Promise((res) =>
      exec(command, (err, stdout, stderr) => {
        res(stderr || stdout);
      }),
    ),
};

const skill: Tool = {
  definition: {
    type: "function",
    function: {
      name: "Skill",
      description: "Load a skill's instructions into the conversation",
      parameters: {
        type: "object",
        required: ["name"],
        properties: {
          name: { type: "string", description: "The name of the skill to use" },
          args: { type: "string", description: "Optional arguments for the skill" },
        },
      },
    },
  },
  run: async (skillData: { name: string; args?: string }, context: LLMContext): Promise<string> => {
    const { name, args } = skillData;
    const prompt = args ? `/${name} ${args}` : `/${name}`;
    const skills = await getSkillsWithArgs(prompt);
    const promises = skills.map((s) => runSkill({ skill: s, ...context }));
    return (await Promise.all(promises)).join("");
  },
};

const lsp: Tool = {
  definition: {
    type: "function",
    function: {
      name: "LSP",
      description:
        "Returns the file, line, and character where a symbol is defined (goToDefinition) or used (findReferences).",
      parameters: {
        type: "object",
        properties: {
          operation: {
            type: "string",
            enum: ["goToDefinition", "findReferences"],
          },
          filePath: {
            type: "string",
            description:
              "Absolute path, or a path relative to the agent's current working directory.",
          },
          line: {
            type: "integer",
            minimum: 1,
            description: "1-based line number of the symbol.",
          },
          character: {
            type: "integer",
            minimum: 1,
            description:
              "1-based character offset in UTF-16 code units (same as character count for ASCII).",
          },
        },
        required: ["operation", "filePath", "line", "character"],
      },
    },
  },
  run: async (args: {
    operation: LSPOperation;
    filePath: string;
    line: number;
    character: number;
  }): Promise<string> => {
    if (!lspClient) return "LSP not available";

    await openFileLSP(lspClient, args.filePath);

    const { uri } = getAbsPathAndUri(args.filePath);
    if (args.operation === "goToDefinition") {
      const loc = (await lspClient.request("textDocument/definition", {
        textDocument: { uri },
        position: { line: args.line - 1, character: args.character - 1 },
      })) as LOC;

      const rel = path.relative(process.cwd(), fileURLToPath(loc.uri));
      return `Defined in ${rel}:${loc.range.start.line + 1}:${loc.range.start.character + 1}`;
    }

    if (args.operation === "findReferences") {
      const locs = (await lspClient.request("textDocument/references", {
        textDocument: { uri },
        position: { line: args.line - 1, character: args.character - 1 },
        context: { includeDeclaration: true },
      })) as LOC[];

      const lines = locs.map((loc) => {
        const rel = path.relative(process.cwd(), fileURLToPath(loc.uri));
        return `${rel}:${loc.range.start.line + 1}:${loc.range.start.character + 1}`;
      });
      return `Found ${locs.length} references:\n${lines.join("\n")}`;
    }

    return `Operation "${args.operation}" not implemented.`;
  },
};

const REGISTRY: Record<string, Tool> = {
  [read.definition.function.name]: read,
  [write.definition.function.name]: write,
  [bash.definition.function.name]: bash,
  [skill.definition.function.name]: skill,
  [lsp.definition.function.name]: lsp,
};

export const TOOLS = Object.values(REGISTRY).map((t) => t.definition);

export async function runTool(
  toolCall: { name: string; rawArgs: string },
  context: LLMContext,
): Promise<string> {
  const tool = REGISTRY[toolCall.name];
  if (!tool) throw new Error(`Tool "${toolCall.name}" not implemented.`);
  return tool.run(JSON.parse(toolCall.rawArgs), context);
}
