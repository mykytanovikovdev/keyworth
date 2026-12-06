import { describe, expect, it } from "vitest";
import type { ChatUIMessage } from "../../../src/features/chat/conversation.ts";
import {
  figuresNotSeen,
  markFigures,
  uncheckedIn,
} from "../../../src/features/chat/figure-marks.ts";

/*
 * Which figures of an answer are marked as not found in the user's data, and
 * how: the marks the person sees under a finished answer.
 */

describe("figures not seen", () => {
  const seen = [0.6593, 0.1742, 88000, 62];

  it("marks a figure no tool gave, once, as the answer writes it", () => {
    expect(
      figuresNotSeen(
        "Bitcoin 65.93% and Ethereum 17.42%: together 83.35%, yes 83.35%.",
        seen,
      ),
    ).toEqual(["83.35"]);
    expect(figuresNotSeen("Биткоин дороже в 1 419 раз", seen)).toEqual([
      "1 419",
    ]);
  });

  it("leaves dates, years, small counts and the tools' own figures alone", () => {
    expect(
      figuresNotSeen(
        "Since 2025-01-10, in 2017, 3 coins; BTC at $88,000 and LTC at 62.",
        seen,
      ),
    ).toEqual([]);
  });
});

describe("an answer's figures from nowhere", () => {
  const messages = [
    {
      id: "q1",
      role: "user",
      parts: [{ type: "text", text: "What if I add $2,000?" }],
    },
    {
      id: "a1",
      role: "assistant",
      parts: [
        {
          type: "tool-get_portfolio",
          toolCallId: "c1",
          state: "output-available",
          input: {},
          output: { holdings: [{ share: 0.6593 }] },
        },
        {
          type: "text",
          text: "Bitcoin is 65.93%; with $2,000 more it would be 70.1%.",
          state: "done",
        },
      ],
    },
  ] as unknown as ChatUIMessage[];

  it("checks the answer against the questions and the tools' results", () => {
    expect(uncheckedIn(messages, "a1")).toEqual(["70.1"]);
    expect(uncheckedIn(messages, "q1")).toEqual([]);
    expect(uncheckedIn(messages, "nope")).toEqual([]);
  });
});

describe("the marks in the answer", () => {
  const tree = (text: string) => ({
    type: "root",
    children: [
      {
        type: "element",
        tagName: "p",
        children: [{ type: "text", value: text }],
      },
      {
        type: "element",
        tagName: "code",
        children: [{ type: "text", value: "83.35" }],
      },
    ],
  });

  it("wraps the figure where it stands alone, not inside a longer number or code", () => {
    const root = tree("about 83.35% of 183.35 or 83.351");
    markFigures(["83.35"])()(root);
    expect(JSON.stringify(root.children[0])).toBe(
      JSON.stringify({
        type: "element",
        tagName: "p",
        children: [
          { type: "text", value: "about " },
          {
            type: "element",
            tagName: "span",
            properties: { className: ["figure-unchecked"] },
            children: [{ type: "text", value: "83.35" }],
          },
          { type: "text", value: "% of 183.35 or 83.351" },
        ],
      }),
    );
    expect(root.children[1]?.children).toEqual([
      { type: "text", value: "83.35" },
    ]);
  });
});
