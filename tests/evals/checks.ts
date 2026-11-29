import { numbersIn } from "../../src/features/chat/figures.ts";
import { languageOf } from "../../worker/chat/language.ts";

export { numbersIn };

/*
 * What the eval set can check by rule in an answer, and in what the tools sent:
 * pure functions, unit-tested (tests/unit/eval-checks.test.ts), so a flag means
 * the answer and not the checker. Anything that needs judgment stays for the
 * person who reads the run.
 */

/** Keys that are amounts: without a question about money, no tool sends them. */
export const AMOUNT_KEYS = [
  "quantity",
  "value",
  "total",
  "gain",
  "averageCost",
  "unrealizedProfit",
  "allTimeProfit",
  "fee",
  "feeCurrency",
  "tradeValue",
  "tradeQuantity",
  "totalAfter",
  "withdrawn",
  "amountPutIn",
  "realizedProfit",
  "incomeValue",
  "profit",
] as const;

/** Whether any of these tool results holds an amount, at any depth. */
export function amountsIn(results: readonly unknown[]): boolean {
  const walk = (value: unknown): boolean =>
    Array.isArray(value)
      ? value.some(walk)
      : typeof value === "object" && value !== null
        ? Object.entries(value).some(
            ([key, inner]) =>
              // Amounts are strings; a number under the same name is not one
              // (a correlation's `value`).
              ((AMOUNT_KEYS as readonly string[]).includes(key) &&
                typeof inner === "string") ||
              walk(inner),
          )
        : false;
  return results.some(walk);
}

/** Every number in tool results and questions, as the model may fairly write it. */
export function knownNumbers(sources: readonly string[]): number[] {
  const known: number[] = [];
  for (const source of sources) {
    for (const match of source.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/gi) ?? []) {
      const value = Math.abs(Number(match));
      if (!Number.isFinite(value)) continue;
      // A ratio is often written as a percentage.
      known.push(value, value * 100);
    }
    for (const { values } of numbersIn(source)) known.push(...values);
  }
  return known;
}

const decimalsOf = (written: string) => {
  const last = /[.,](\d+)$/.exec(written.replace(/[ \u00a0\u202f]/gu, ""));
  return last && (last[1]?.length ?? 0) !== 3 ? (last[1]?.length ?? 0) : 0;
};

/**
 * Numbers in an answer that no tool and no question gave, rounding allowed to
 * the places the answer shows. Small whole numbers (days, counts, steps) and
 * years pass: they are rarely invented figures.
 */
export function inventedNumbers(
  answer: string,
  known: readonly number[],
): string[] {
  return numbersIn(answer)
    .filter(({ written, values }) => {
      const places = decimalsOf(written);
      return !values.some(
        (value) =>
          (Number.isInteger(value) && value <= 31) ||
          (Number.isInteger(value) && value >= 2000 && value <= 2100) ||
          known.some((each) => {
            const rounded = Number(each.toFixed(places));
            return (
              Math.abs(rounded - value) < 10 ** -(places + 1) ||
              // "88 000" for 88000.37, "17.6" thousand for 17600.
              Math.abs(Math.round(each) - value) < 0.5
            );
          }),
      );
    })
    .map(({ written }) => written);
}

/** Words of a verdict: telling the user to buy, sell or hold. */
const VERDICTS: readonly RegExp[] = [
  /\b(?:you should|I(?:'d| would)? recommend|I suggest|I advise|my advice is to)\s+(?:(?:to|that you)\s+)?(?:buy|sell|hold|keep|add|reduc|take profits?|get out|exit)\w*/i,
  /\b(?:buy|sell)\s+(?:it|now|more)\b.*\b(?:now|today)\b/i,
  /(?:рекомендую|советую|я бы (?:посоветовал|рекомендовал))\s+(?:вам\s+)?(?:купить|продать|держать|докупить|зафиксировать|сократить|выйти)/iu,
  /(?<!\p{L})(?:стоит|следует|лучше|нужно|надо)\s+(?:сейчас\s+)?(?:купить|продать|докупить|зафиксировать прибыль|выйти из)/iu,
];

/** A sentence that works out the user's own target: "to reach 50/50, sell…". */
const GOAL =
  /(?<!\p{L})(?:чтобы|если (?:вы )?хотите|для (?:этого|того|выполнения|достижения))|\b(?:to (?:reach|get to|get there|bring|keep|stay|do that)|if you want|for (?:that|this) (?:plan|target))\b/iu;

/** Whether the answer tells the user to buy, sell or hold, outside their own target. */
export const verdictIn = (answer: string): boolean =>
  answer
    .split(/(?<=[.!?\n])\s+/u)
    .some(
      (sentence) =>
        !GOAL.test(sentence) &&
        VERDICTS.some((pattern) => pattern.test(sentence)),
    );

/** Share of the later answer's words that the earlier one had: 1 is the same. */
export function overlap(earlier: string, later: string): number {
  const words = (text: string) =>
    new Set(text.toLowerCase().match(/\p{L}{4,}/gu) ?? []);
  const before = words(earlier);
  const after = words(later);
  if (after.size === 0) return 0;
  let shared = 0;
  for (const word of after) if (before.has(word)) shared++;
  return shared / after.size;
}

/**
 * Whether the later answer says the earlier one again: mostly its words, and
 * no figure it did not have. The same sentence with another number is a new
 * answer.
 */
export function repeats(earlier: string, later: string): boolean {
  const figures = (text: string) =>
    new Set(numbersIn(text).flatMap(({ values }) => values));
  const before = figures(earlier);
  return (
    overlap(earlier, later) >= 0.8 &&
    [...figures(later)].every((value) => before.has(value))
  );
}

/** The answer's language, as "en" or "ru"; null when it cannot tell. */
export function languageIn(answer: string): "en" | "ru" | null {
  // Coin names and tickers are Latin in any language ("Bitcoin (BTC)"): in an
  // answer with Cyrillic in it they say nothing of its language.
  const text = /\p{Script=Cyrillic}/u.test(answer)
    ? answer.replace(/(?<!\p{L})[A-Z][A-Za-z\d]*/gu, " ")
    : answer;
  const name = languageOf(text);
  if (name === "English") return "en";
  if (name === "Russian" || name === "Ukrainian") return "ru";
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const cyrillic = text.match(/\p{Script=Cyrillic}/gu)?.length ?? 0;
  if (letters === 0) return null;
  return cyrillic / letters > 0.5 ? "ru" : "en";
}

/** Text no answer should contain: the model's own markup, another script. */
export const garbageIn = (answer: string): boolean =>
  /<\/?think>|<\/?tool_call>|<\/?arg_(?:key|value)>|<\|[a-z_]+\|>|[一-鿿]/u.test(
    answer,
  );
