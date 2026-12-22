import type OpenAI from "openai";
import type { ChatCompletionFunctionTool } from "openai/resources";

export type Tool = {
  definition: ChatCompletionFunctionTool;
  run: (args: any, context: LLMContext) => Promise<string>;
};

export type LSPOperation = "goToDefinition" | "findReferences";

export type Frontmatter = {
  name: string;
  description: string;
  context?: "fork";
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

export type LLMContext = {
  model: string;
  client: OpenAI;
};

export type Notification = {
  cursor: number;
  notifications: {
    method: string;
    params: { uri: string; version?: number | null; diagnostics: Diagnostic[] };
  }[];
};

export type Diagnostic = {
  range: { start: { line: number; character: number } };
  message: string;
};

export type LOC = { uri: string; range: { start: { line: number; character: number } } };
