import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import { isSeen, numbersSeen } from "../../../src/features/chat/figures.ts";

/*
 * Which numbers a conversation holds, for the `calculate` tool: the user's
 * messages and the tools' results, not the model's own text or tool inputs.
 */

const conversation: ModelMessage[] = [
  { role: "user", content: "Купил 5 LTC по 59 222,29 — это 30%?" },
  {
    role: "assistant",
    content: [
      { type: "text", text: "Bitcoin is 777.77." },
      {
        type: "tool-call",
        toolCallId: "call-9",
        toolName: "get_portfolio",
        input: { invented: 4242.42 },
      },
    ],
  },
  {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: "call-9",
        toolName: "get_portfolio",
        output: {
          type: "json",
          value: {
            holdings: [{ share: 0.6593, change: -0.0125, price: "88000.37" }],
          },
        },
      },
    ],
  },
];

describe("numbers a conversation holds", () => {
  const seen = numbersSeen(conversation);

  it("reads the user's words and the tools' results", () => {
    expect(seen).toEqual(
      expect.arrayContaining([59222.29, 30, 0.6593, 0.0125, 88000.37]),
    );
  });

  it("leaves out the model's own text and tool inputs", () => {
    expect(seen).not.toContain(777.77);
    expect(seen).not.toContain(4242.42);
    expect(isSeen(777.77, seen)).toBe(false);
    expect(isSeen(4242.42, seen)).toBe(false);
  });

  it("takes a figure as the model fairly writes it", () => {
    expect(isSeen(65.93, seen)).toBe(true); // a share as a percentage
    expect(isSeen(0.3, seen)).toBe(true); // 30% as a share
    expect(isSeen(-1.25, seen)).toBe(true); // a change, either sign
    expect(isSeen(88000, seen)).toBe(true); // rounded to what it shows
    expect(isSeen(88000.4, seen)).toBe(true);
    expect(isSeen(2, seen)).toBe(true); // a whole number to divide by
    expect(isSeen(88001, seen)).toBe(false);
    expect(isSeen(65.94, seen)).toBe(false);
  });
});
