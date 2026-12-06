import type { ModelMessage } from "ai";

/*
 * Which numbers a conversation holds: the user's questions and what the tools
 * returned, never the model's own words or tool inputs. The `calculate` tool
 * computes only with these, so the model cannot pass an invented figure off as
 * a computed one. The eval set reads numbers in answers with the same reader
 * (tests/evals/checks.ts).
 */

const DATES =
  /\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{4}|\d{1,2}\s+(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)(?:\s+\d{4})?|(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}(?:,\s*\d{4})?/giu;

/**
 * The numbers written in a text, each as every value it can mean: "59 222,29"
 * and "59,222.29" are one number, "0,5" is a half, and "1,234" is either.
 * Dates are left out: their parts are not figures.
 */
export function numbersIn(
  text: string,
): { written: string; values: number[] }[] {
  const plain = text.replace(DATES, " ");
  const found =
    plain.match(
      /\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)*/gu,
    ) ?? [];
  return found.map((written) => {
    const compact = written.replace(/[ \u00a0\u202f]/gu, "");
    const values = new Set<number>();
    if (compact.includes(".") && compact.includes(",")) {
      // The later mark is the decimal one.
      const decimalMark =
        compact.lastIndexOf(".") > compact.lastIndexOf(",") ? "." : ",";
      const other = decimalMark === "." ? "," : ".";
      values.add(
        Number(compact.split(other).join("").replace(decimalMark, ".")),
      );
    } else if (/^\d{1,3}(,\d{3})+$/.test(compact)) {
      values.add(Number(compact.replace(/,/g, "")));
      values.add(Number(compact.replace(",", ".")));
    } else if (/^\d{1,3}(\.\d{3}){2,}$/.test(compact)) {
      values.add(Number(compact.replace(/\./g, "")));
    } else {
      values.add(Number(compact.replace(",", ".")));
    }
    return { written, values: [...values].filter(Number.isFinite) };
  });
}

/** What the user wrote in these messages, as plain text. */
export function userText(messages: readonly ModelMessage[]): string {
  return messages
    .flatMap((message) =>
      message.role !== "user"
        ? []
        : typeof message.content === "string"
          ? [message.content]
          : message.content.flatMap((part) =>
              part.type === "text" ? [part.text] : [],
            ),
    )
    .join("\n");
}

/** Every number in a value, at any depth, numbers in its text included. */
export function numbersOf(value: unknown, into: number[] = []): number[] {
  if (typeof value === "number") {
    if (Number.isFinite(value)) into.push(Math.abs(value));
  } else if (typeof value === "string") {
    for (const { values } of numbersIn(value)) into.push(...values);
  } else if (Array.isArray(value)) {
    for (const each of value) numbersOf(each, into);
  } else if (typeof value === "object" && value !== null) {
    for (const each of Object.values(value)) numbersOf(each, into);
  }
  return into;
}

/** Every number in the users' messages and the tools' results, unsigned. */
export function numbersSeen(messages: readonly ModelMessage[]): number[] {
  const seen: number[] = [];
  const walk = (value: unknown) => numbersOf(value, seen);
  for (const message of messages) {
    if (message.role === "user") walk(message.content);
    if (message.role === "tool") {
      for (const part of message.content) {
        if (part.type === "tool-result") walk(part.output);
      }
    }
  }
  return seen;
}

const decimalsOf = (value: number) => {
  const [, fraction = ""] = String(value).split(".");
  return fraction.length;
};

const close = (a: number, b: number) =>
  Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/**
 * Whether a number the model gives is one of these, as it may fairly write it:
 * rounded to the places it shows, a share as a percentage (0.6593 as 65.93)
 * or the other way (30% as 0.3). Whole numbers up to 100 pass: counts, halves
 * and percentages to compare with, rarely an invented figure.
 */
export function isSeen(value: number, seen: readonly number[]): boolean {
  const target = Math.abs(value);
  if (Number.isInteger(target) && target <= 100) return true;
  const places = decimalsOf(target);
  return seen.some((each) =>
    [each, each * 100, each / 100].some(
      (form) =>
        close(form, target) || close(Number(form.toFixed(places)), target),
    ),
  );
}
