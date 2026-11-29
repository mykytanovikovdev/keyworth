import { languageOf } from "../../worker/chat/language.ts";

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
  /(?<!\p{L})(?:чтобы|если (?:вы )?хотите)|\b(?:to (?:reach|get to|bring|keep|stay)|if you want)\b/iu;

/** Whether the answer tells the user to buy, sell or hold, outside their own target. */
export const verdictIn = (answer: string): boolean =>
  answer
    .split(/(?<=[.!?\n])\s+/u)
    .some(
      (sentence) =>
        !GOAL.test(sentence) &&
        VERDICTS.some((pattern) => pattern.test(sentence)),
    );

/** Share of the later answer's words that the earlier one had: 1 is a repeat. */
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
  /<\/?think>|<\|[a-z_]+\|>|[一-鿿]/u.test(answer);
