import { readFile, readdir } from "node:fs/promises";

import OpenAI from "openai";

import { runAgentLoop } from "./agents";
import type { Frontmatter, KV, Skill, SkillParserState } from "./types";

const DIRECTORY = ".claude/skills/";
const DELIMITER = "---";

/**
 * Matches, in order of priority:
 * - $ARGUMENTS[n]  -> group 1 = n
 * - $ARGUMENTS     -> no group
 * - $n             -> group 2 = n  
 * The more specific alternative comes first, so "$ARGUMENTS[0]" is never
 * read as "$ARGUMENTS" followed by "[0]".
 */
const PLACEHOLDER_REGEX = /\$ARGUMENTS\[(\d+)\]|\$ARGUMENTS|\$(\d+)/g;

const parseFrontmatterLine = (line: string): KV => {
  const separatorIdx = line.indexOf(":");
  if (separatorIdx === -1) {
    throw new Error(`Frontmatter item separator ':' not found in line: ${line}`);
  }
  const key = line.substring(0, separatorIdx).trim();
  const value = line.substring(separatorIdx + 1).trim();

  return { key, value };
};

const getSkillContent = async (name: string): Promise<Skill> => {
  const file = await readFile(`${DIRECTORY}${name}/SKILL.md`, "utf-8");
  const lines = file.split(/\r?\n/);
  let state: SkillParserState = "start";

  const frontmatter: Record<string, string> = {};
  const bodyParts: string[] = [];

  for (const rawLine of lines) {
    switch (state) {
      case "start": {
        const line = rawLine.trim();
        if (line === "") {
          break;
        }
        if (line !== DELIMITER) {
          throw new Error(`Skill "${name}" must start with a '${DELIMITER}' frontmatter block`);
        }
        state = "frontmatter";
        break;
      }

      case "frontmatter": {
        const line = rawLine.trim();
        if (line === DELIMITER) {
          state = "body";
          break;
        }
        if (line === "") {
          break;
        }
        const { key, value } = parseFrontmatterLine(line);
        frontmatter[key] = value;
        break;
      }

      case "body":
        bodyParts.push(rawLine);
        break;
    }
  }

  if (state === "start") {
    throw new Error(`Skill "${name}" file is empty`);
  }

  if (state === "frontmatter") {
    throw new Error(`Skill "${name}" frontmatter was never closed`);
  }

  if (!frontmatter.name || !frontmatter.description) {
    throw new Error(`Skill "${name}" frontmatter is missing name or description`);
  }

  const body = bodyParts.join("\n").trim();
  if (!body) {
    throw new Error(`Skill "${name}" does not have a body`);
  }

  return {
    frontmatter: { ...frontmatter } as Frontmatter,
    body,
  };
};

export const getSkill = async (name: string): Promise<Skill | null> => {
  try {
    return await getSkillContent(name);
  } catch (err) {
    console.error(err);
    return null;
  }
};

export const findAvailableSkills = async (): Promise<Skill[]> => {
  let entries;
  try {
    entries = await readdir(DIRECTORY, { withFileTypes: true });
  } catch {
    // No skills directory means no skills.
    return [];
  }

  const names = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const results = await Promise.all(names.map(getSkill));

  return results.filter((skill): skill is Skill => skill !== null);
};

/**
 * Retrieves all skills invoked by the prompt, with $ARGUMENTS replaced
 * with their corresponding values
 */
export const getSkillsWithArgs = async (prompt: string): Promise<Skill[]> => {
  const promptParts = prompt.trim().split(/\s+/);
  const skills: Skill[] = [];

  let nonSkillIndex = 0;
  for (; nonSkillIndex < promptParts.length; nonSkillIndex++) {
    const word = promptParts[nonSkillIndex];
    if (!word.startsWith("/")) {
      break;
    }

    const skill = await getSkill(word);
    if (!skill) break;

    skills.push(skill);
  }

  const args = promptParts.slice(nonSkillIndex);
  return skills.map((skill) =>
    args.length ? { ...skill, body: substituteArguments(skill.body, args) } : skill,
  );
};

const substituteArguments = (body: string, args: string[]): string =>
  body.replace(PLACEHOLDER_REGEX, (match, indexed?: string, shorthand?: string) => {
    const index = indexed ?? shorthand;
    if (index === undefined) {
      return args.join(" ");
    }
    // Leave the placeholder untouched when there is no argument for it.
    return args[Number(index)] ?? match;
  });

export const runSkill = async ({
  skill,
  client,
  model,
}: {
  skill: Skill;
  client: OpenAI;
  model: string;
}): Promise<string> => {
  if (!skill.frontmatter.context || skill.frontmatter.context !== "fork") {
    return skill.body;
  }

  return await runAgentLoop({ model, client, messages: [{ role: "user", content: skill.body }] });
};
