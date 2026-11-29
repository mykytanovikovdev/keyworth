import { isStepCount, type LanguageModel, ToolLoopAgent } from "ai";
import { CHAT_LIMITS } from "../../../shared/schemas/chat.ts";
import { latestMessages } from "./history.ts";
import type { ChatTools } from "./tools.ts";

/*
 * The chat's agent: its loop of model steps and tool calls, with the limits
 * the server enforces too. The page gives it the model client pointed at
 * Keyworth's server; the eval set gives it the same client pointed at the
 * model through the server's own request (tests/evals).
 */

export function chatAgent(model: LanguageModel, tools: ChatTools) {
  return new ToolLoopAgent({
    model,
    tools,
    stopWhen: isStepCount(CHAT_LIMITS.maxSteps),
    // A refused or failed call is not asked again on its own: each try spends
    // the day's budget and the minute's limit.
    maxRetries: 0,
    prepareStep: ({ messages }) => ({ messages: latestMessages(messages) }),
  });
}
