import { type Decimal, decimal, ZERO } from "../money/decimal.ts";

/*
 * The arithmetic the chat's assistant asks for (its `calculate` tool): the
 * model does not compute (CLAUDE.md, rule 7), so a difference, a ratio, a
 * percentage change or a sum of figures it already has is done here, exactly,
 * on decimals. Which figures it may use is the tool's check, not this file's.
 */

export const OPERATIONS = [
  "difference",
  "ratio",
  "percent_change",
  "sum",
] as const;

export type Operation = (typeof OPERATIONS)[number];

export type Arithmetic =
  { ok: true; value: Decimal } | { ok: false; reason: "count" | "zero" };

/**
 * difference a − b, ratio a ÷ b, percent_change from a to b as a share of a
 * ((b − a) ÷ a), sum of two or more. The first three take exactly two numbers.
 */
export function arithmetic(
  operation: Operation,
  numbers: readonly Decimal[],
): Arithmetic {
  if (operation === "sum") {
    return numbers.length < 2
      ? { ok: false, reason: "count" }
      : {
          ok: true,
          value: numbers.reduce((sum, each) => sum.plus(each), ZERO),
        };
  }
  const [a, b] = numbers;
  if (numbers.length !== 2 || !a || !b) return { ok: false, reason: "count" };
  switch (operation) {
    case "difference":
      return { ok: true, value: a.minus(b) };
    case "ratio":
      return b.eq(ZERO)
        ? { ok: false, reason: "zero" }
        : { ok: true, value: a.div(b) };
    case "percent_change":
      return a.eq(ZERO)
        ? { ok: false, reason: "zero" }
        : { ok: true, value: b.minus(a).div(a) };
  }
}

/** A JSON number as a decimal, digit for digit ("1e-7" included). */
export const decimalOf = (value: number): Decimal => decimal(String(value));
