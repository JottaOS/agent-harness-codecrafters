import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources";

import { findAvailableSkills, getSkillsWithArgs, runSkill } from "./skills";
import { TOOLS, collectNewDiagnostics, runTool } from "./tools";

export const prepareInitialMessages = async ({
  client,
  model,
  prompt,
}: {
  client: OpenAI;
  model: string;
  prompt: string;
}): Promise<ChatCompletionMessageParam[]> => {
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
    const skillsWithArgs = await getSkillsWithArgs(prompt);
    for (const skill of skillsWithArgs) {
      const content = await runSkill({ skill, client, model });
      messages.push({ role: "user", content });
    }
  } else {
    messages.push({ role: "user", content: prompt });
  }

  return messages;
};

export const runAgentLoop = async ({
  model,
  messages: initialMessages,
  client,
}: {
  model: string;
  messages: ChatCompletionMessageParam[];
  client: OpenAI;
}): Promise<string> => {
  // safely push messages to a new copy
  const messages = [...initialMessages];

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
      return message.content || "";
    }

    for (const toolCall of message.tool_calls) {
      if (toolCall.type !== "function") {
        throw new Error("Custom toolcalls not implemented yet.");
      }

      const { name, arguments: rawArgs } = toolCall.function;
      try {
        const result = await runTool({ name, rawArgs }, { client, model });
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

    const last = messages.at(-1);
    if (last?.role === "tool") last.content += await collectNewDiagnostics();
  }
};
