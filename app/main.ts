import OpenAI from "openai";

import { prepareInitialMessages, runAgentLoop } from "./agents";
import { LSPClient } from "./lsp_client";
import { setLSPClient } from "./tools";

async function main() {
  const [, , flag, prompt] = process.argv;
  const apiKey = process.env.OPENROUTER_API_KEY;
  const baseURL = process.env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1";
  const model = process.env.OPENROUTER_MODEL ?? "anthropic/claude-haiku-4.5";

  if (!apiKey) {
    throw new Error(
      "OPENROUTER_API_KEY is not set. CodeCrafters sets it when you run `codecrafters test` or `codecrafters submit`. To run your program directly, set it to your own OpenRouter key.",
    );
  }
  if (flag !== "-p" || !prompt) {
    throw new Error("error: -p flag is required");
  }

  const client = new OpenAI({
    apiKey: apiKey,
    baseURL: baseURL,
  });

  setLSPClient(await LSPClient.fromEnvironment());
  const messages = await prepareInitialMessages({ client, model, prompt });
  const content = await runAgentLoop({ client, model, messages });

  console.log(content);

  return;
}

main();
