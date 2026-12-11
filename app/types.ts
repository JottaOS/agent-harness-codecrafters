import type { ChatCompletionFunctionTool } from "openai/resources";

export type Tool = {
  definition: ChatCompletionFunctionTool;
  run: (args: any) => Promise<string>;
};

type Frontmatter = {
  name: string;
  description: string;
};

export type Skill = {
  frontmatter: Frontmatter;
  body: string;
};

export type SkillParserState = "start" | "frontmatter" | "body";

export type KV = {
  key: string;
  value: string;
};
