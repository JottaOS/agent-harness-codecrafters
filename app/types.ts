import type { ChatCompletionFunctionTool } from "openai/resources";

export type Tool = {
  definition: ChatCompletionFunctionTool;
  run: (args: any) => Promise<string>;
};
