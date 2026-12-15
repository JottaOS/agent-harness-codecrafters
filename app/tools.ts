import { exec } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";

import { getSkillBodies } from "./skills";
import type { Tool } from "./types";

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
      description: "Write content to a file",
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
  run: async ({ name, args }: { name: string; args?: string }) => {
    const prompt = args ? `/${name} ${args}` : `/${name}`;
    const bodies = await getSkillBodies(prompt);
    return bodies.join("");
  },
};

const REGISTRY: Record<string, Tool> = {
  [read.definition.function.name]: read,
  [write.definition.function.name]: write,
  [bash.definition.function.name]: bash,
  [skill.definition.function.name]: skill,
};

export const TOOLS = Object.values(REGISTRY).map((t) => t.definition);

export async function runTool(name: string, rawArgs: string): Promise<string> {
  const tool = REGISTRY[name];
  if (!tool) throw new Error(`Tool "${name}" not implemented.`);
  return tool.run(JSON.parse(rawArgs));
}
