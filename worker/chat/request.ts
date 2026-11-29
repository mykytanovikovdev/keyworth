import { CHAT_LIMITS, type ChatMessage } from "../../shared/schemas/chat.ts";
import { languageLine } from "./language.ts";
import { CHAT_MODEL } from "./model.ts";
import { systemPrompt } from "./prompt.ts";
import { TOOL_DEFINITIONS } from "./tools.ts";

/*
 * What the server sends the model for one step: its model, its instructions,
 * its tools and its limits, with the conversation the browser sent. Only the
 * messages come from the browser (shared/schemas/chat.ts keeps nothing else).
 * The eval set builds its requests here too, so it asks the model exactly as
 * the app does.
 */

export function modelRequest(messages: readonly ChatMessage[], today: string) {
  const latest = recent(messages);
  const lastStep = stepsSinceQuestion(latest) >= CHAT_LIMITS.maxSteps - 1;
  return {
    model: CHAT_MODEL.id,
    messages: [
      { role: "system", content: systemPrompt(today) },
      ...latest,
      { role: "system", content: languageLine(latestQuestion(latest)) },
    ],
    tools: TOOL_DEFINITIONS,
    // On the last step the model must answer with what it has.
    tool_choice: lastStep ? "none" : "auto",
    max_tokens: CHAT_MODEL.maxOutputTokens,
    temperature: CHAT_MODEL.temperature,
    stream: true,
    stream_options: { include_usage: true },
    chat_template_kwargs: { enable_thinking: CHAT_MODEL.thinking },
  };
}

/**
 * The latest messages, starting at a question: the model gets the last
 * `modelMessages`, the browser keeps the rest. A cut that started inside a
 * step would hand the model a tool result without its call.
 */
function recent(messages: readonly ChatMessage[]): ChatMessage[] {
  const latest = messages.slice(-CHAT_LIMITS.modelMessages);
  const first = latest.findIndex(({ role }) => role === "user");
  return first === -1 ? latest : latest.slice(first);
}

/** The latest question's words: only its language is told on (language.ts). */
function latestQuestion(messages: readonly ChatMessage[]): string {
  const question = messages.findLast(({ role }) => role === "user");
  return question?.content ?? "";
}

/** Model steps already taken for the latest question: its answers so far. */
function stepsSinceQuestion(messages: readonly ChatMessage[]): number {
  const question = messages.findLastIndex(({ role }) => role === "user");
  return messages.slice(question + 1).filter(({ role }) => role === "assistant")
    .length;
}
