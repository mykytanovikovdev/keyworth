import { isTextUIPart, isToolUIPart } from "ai";
import type { ChatUIMessage } from "./conversation.ts";
import { isSeen, numbersIn, numbersOf } from "./figures.ts";

/*
 * Figures in an answer that the conversation did not hold: no tool returned
 * them and the user did not write them. The model is told never to compute,
 * and the tools compute for it, but it still slips: an answer then shows which
 * of its figures came from nowhere, so the person can check them. A mark means
 * "not found in your data", not "wrong": a year a coin started or a general
 * fact can be right. Dates, years and small whole numbers are not marked.
 */

/** The figures as the answer writes them, each once, in order. */
export function figuresNotSeen(
  answer: string,
  seen: readonly number[],
): string[] {
  const marked = numbersIn(answer)
    .filter(
      ({ values }) =>
        !values.some(
          (value) =>
            (Number.isInteger(value) && value >= 1900 && value <= 2100) ||
            isSeen(value, seen),
        ),
    )
    .map(({ written }) => written);
  return [...new Set(marked)];
}

/** At most this many marks an answer keeps: past them it says nothing new. */
export const MAX_MARKS = 20;

/**
 * The figures of one answer that its conversation did not hold, up to it:
 * the questions and the tools' results, as the page has them.
 */
export function uncheckedIn(
  messages: readonly ChatUIMessage[],
  answerId: string,
): string[] {
  const at = messages.findIndex(({ id }) => id === answerId);
  const answer = messages[at];
  if (answer?.role !== "assistant") return [];
  const seen: number[] = [];
  for (const message of messages.slice(0, at + 1)) {
    for (const part of message.parts) {
      if (message.role === "user" && isTextUIPart(part)) {
        numbersOf(part.text, seen);
      } else if (isToolUIPart(part) && part.state === "output-available") {
        numbersOf(part.output, seen);
      }
    }
  }
  const text = answer.parts
    .filter(isTextUIPart)
    .map(({ text: each }) => each)
    .join("\n\n");
  return figuresNotSeen(text, seen).slice(0, MAX_MARKS);
}

interface Node {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
}

const WHOLE = new Set(["code", "pre"]);

/** Wraps the given figures, where they stand as numbers of their own. */
function marked(text: string, figures: readonly string[]): Node[] {
  const nodes: Node[] = [];
  let rest = text;
  for (;;) {
    let first: { at: number; figure: string } | null = null;
    for (const figure of figures) {
      let at = rest.indexOf(figure);
      // Not inside a longer number: "3.5" is not marked in "13.55".
      while (
        at !== -1 &&
        (/[\d.,]/.test(rest[at - 1] ?? "") ||
          /\d/.test(rest[at + figure.length] ?? "") ||
          /[.,]\d/.test(rest.slice(at + figure.length, at + figure.length + 2)))
      ) {
        at = rest.indexOf(figure, at + 1);
      }
      if (at !== -1 && (first === null || at < first.at)) {
        first = { at, figure };
      }
    }
    if (!first) break;
    if (first.at > 0)
      nodes.push({ type: "text", value: rest.slice(0, first.at) });
    nodes.push({
      type: "element",
      tagName: "span",
      properties: { className: ["figure-unchecked"] },
      children: [{ type: "text", value: first.figure }],
    });
    rest = rest.slice(first.at + first.figure.length);
  }
  if (rest) nodes.push({ type: "text", value: rest });
  return nodes;
}

function wrap(node: Node, figures: readonly string[]) {
  if (!node.children || WHOLE.has(node.tagName ?? "")) return;
  node.children = node.children.flatMap((child) => {
    if (child.type === "text" && child.value)
      return marked(child.value, figures);
    wrap(child, figures);
    return [child];
  });
}

/** A plugin for the markdown renderer: underlines the figures given. */
export const markFigures =
  (figures: readonly string[]) => () => (tree: Node) => {
    if (figures.length > 0) wrap(tree, figures);
  };
