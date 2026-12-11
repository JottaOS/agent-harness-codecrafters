import { readFile, readdir } from "node:fs/promises";

import type { Skill } from "./types";

const DIRECTORY = ".claude/skills/";
const DELIMITER = "---";

type State = "start" | "frontmatter" | "body";
type KV = {
  key: string;
  value: string;
};

const parseFrontmatterLine = (line: string): KV => {
  const separatorIdx = line.indexOf(":");
  if (separatorIdx === -1) {
    throw new Error(`Frontmatter item separator ':' not found in line: ${line}`);
  }
  const key = line.substring(0, separatorIdx).trim();
  const value = line.substring(separatorIdx + 1).trim();

  return { key, value };
};

export const getSkill = async (name: string): Promise<Skill> => {
  const file = await readFile(`${DIRECTORY}${name}/SKILL.md`, "utf-8");
  const lines = file.split("\n").map((line) => line.trim());
  let state: State = "start";

  const frontmatter: Record<string, string> = {};
  const bodyParts: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    switch (state) {
      case "start":
        if (line === DELIMITER) {
          state = "frontmatter";
        }
        break;

      case "frontmatter":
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

      case "body":
        bodyParts.push(line);
        break;
      default:
        break;
    }
  }

  if (state === "start") {
    throw new Error("Skill file is empty");
  }

  if (state === "frontmatter") {
    throw new Error("Skill file frontmatter was never closed");
  }

  if (!frontmatter.name || !frontmatter.description) {
    throw new Error("Frontmatter name or description not found in skill");
  }

  if (!bodyParts.length) {
    throw new Error("Skill file does not have a body");
  }

  return {
    frontmatter: { ...frontmatter } as { name: string; description: string },
    body: bodyParts.join("\n"),
  };
};

export const findAvailableSkills = async (): Promise<Skill[]> => {
  const files = await readdir(DIRECTORY, { withFileTypes: true });
  const skills = files.filter((dir) => dir.isDirectory()).map((dir) => dir.name);
  const promises = skills.map(async skill => {
    try {
      return await getSkill(skill)
    } catch (err) {
      console.error(err);
      return null
    }

  }).filter(skill => skill !== null);

  return await Promise.all(promises);
};
