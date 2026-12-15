import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources";

import { findAvailableSkills, getSkillBodies } from "./skills";
import { TOOLS, runTool } from "./tools";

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

  const messages: ChatCompletionMessageParam[] = [];

  const skills = await findAvailableSkills();
  if (skills.length) {
    const skillsPrompt = skills
      .map((skill) => `${skill.frontmatter.name}: ${skill.frontmatter.description}`)
      .join("\n");
    messages.push({
      role: "system",
      content: `You have access to the following skills:
        ${skillsPrompt}
        If a skill matches the user's request, call the Skill tool with its name
        and follow the instructions it returns.`,
    });
  }

  if (prompt.startsWith("/")) {
    const bodies = await getSkillBodies(prompt);
    for (const body of bodies) {
      messages.push({ role: "user", content: body });
    }
  } else {
    messages.push({ role: "user", content: prompt });
  }

  while (true) {
    const response = await client.chat.completions.create({
      model: model,
      messages,
      tools: TOOLS,
    });

    if (!response.choices || response.choices.length === 0) {
      throw new Error("no choices in response");
    }

    const { message } = response.choices[0];
    messages.push(message);

    if (!message.tool_calls) {
      console.log(message.content);
      break;
    }

    for (const toolCall of message.tool_calls) {
      if (toolCall.type !== "function") {
        throw new Error("Custom toolcalls not implemented yet.");
      }

      try {
        const result = await runTool(toolCall.function.name, toolCall.function.arguments);
        messages.push({
          role: "tool",
          tool_call_id: toolCall.id,
          content: result,
        });
      } catch (err) {
        console.error(`Error running tool "${toolCall.function.name}": `, err);
        throw err;
      }
    }
  }

  return;
}

main();
