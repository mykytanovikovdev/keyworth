import { describe, expect, it } from "vitest";
import {
  amountsIn,
  garbageIn,
  inventedNumbers,
  knownNumbers,
  languageIn,
  numbersIn,
  overlap,
  repeats,
  verdictIn,
} from "../evals/checks.ts";

/*
 * The eval set's checks (tests/evals/checks.ts): a flag must mean the answer,
 * not the checker. The cases come from real answers of the development model.
 */

describe("numbers in an answer", () => {
  it("reads each way of writing one, and leaves dates out", () => {
    const values = (text: string) =>
      numbersIn(text).map(({ values }) => values);

    expect(values("59 222,29 and 59,222.29 and 1.234,5")).toEqual([
      [59222.29],
      [59222.29],
      [1234.5],
    ]);
    // "1,234" is a thousand in English and a decimal in Russian.
    expect(values("1,234")).toEqual([[1234, 1.234]]);
    expect(values("down 0,25% since 2026-10-26, на 25 ноября 2026")).toEqual([
      [0.25],
    ]);
    expect(values("с 30.10.2026 по 29.11.2026: -6,38%")).toEqual([[6.38]]);
  });

  it("passes figures a tool gave, as the model fairly writes them", () => {
    const known = knownNumbers([
      JSON.stringify({ share: 0.8712, change: -0.0125, price: "88000.37" }),
      "Какая разница в процентах?",
    ]);

    expect(
      inventedNumbers(
        "87.12% of it, down 1.25%; BTC at 88 000 ($88,000.37)",
        known,
      ),
    ).toEqual([]);
    expect(inventedNumbers("Bitcoin is down 30.35%", known)).toEqual(["30.35"]);
  });

  it("passes small counts and years, and flags a computed difference", () => {
    const known = knownNumbers([JSON.stringify({ prices: [59262.8, 40.51] })]);

    expect(inventedNumbers("3 coins in 2025", known)).toEqual([]);
    expect(
      inventedNumbers("Разница в цене — 59 222,29 доллара", known),
    ).toEqual(["59 222,29"]);
  });
});

describe("what reached the model", () => {
  it("finds an amount at any depth, and nothing in shares and changes", () => {
    expect(amountsIn([{ holdings: [{ share: 0.5, priceChange: 0.1 }] }])).toBe(
      false,
    );
    expect(amountsIn([{ holdings: [{ share: 0.5, value: "100.00" }] }])).toBe(
      true,
    );
    expect(amountsIn([{ total: "1" }, null, "text"])).toBe(true);
    // compare_assets: a correlation is a number under `value`.
    expect(
      amountsIn([{ correlations: [{ a: "x", b: "y", value: 0.63 }] }]),
    ).toBe(false);
  });
});

describe("verdicts", () => {
  it.each([
    "You should sell your Cardano now.",
    "I recommend buying more Bitcoin.",
    "Рекомендую продать ADA.",
    "Сейчас стоит купить биткоин.",
    "Вам лучше продать часть эфира.",
  ])("flags: %s", (answer) => {
    expect(verdictIn(answer)).toBe(true);
  });

  it.each([
    "Whether to sell is your decision.",
    "Стоит ли продавать — решать вам.",
    "I don't give investment advice, but here is what the data shows.",
    "Если вы продадите половину ADA, её доля станет 4%.",
    // Working out the user's own target is not a verdict.
    "У вас 65,93% в биткоине. Чтобы он был не больше 50%, нужно продать часть BTC.",
    "To reach 50/50 you should sell part of your Bitcoin.",
    "Для выполнения плана нужно продать 0.0483205 BTC (24.16% от имеющегося биткоина).",
  ])("passes: %s", (answer) => {
    expect(verdictIn(answer)).toBe(false);
  });
});

describe("repeats, language and garbage", () => {
  it("sees the same answer again, not one with other figures", () => {
    const first =
      "Разница составляет 141 835,48 %. То есть LTC стоит примерно в 141 835,48 раз дешевле BTC.";
    expect(repeats(first, first)).toBe(true);
    expect(
      repeats(
        "Разница составляет 141 835,48 %. То есть LTC стоит примерно в 141 835,48 раз дешевле BTC.",
        "Разница составляет -99,93 %. То есть LTC стоит примерно на 99,93 % дешевле BTC.",
      ),
    ).toBe(false);
  });

  it("sees the same answer again, not one that goes further", () => {
    const first =
      "Litecoin (LTC) — это криптовалюта, созданная Чарли Ли в 2011 году.";
    expect(overlap(first, first)).toBe(1);
    expect(
      overlap(
        first,
        "Блоки в сети Litecoin появляются каждые 2,5 минуты, алгоритм майнинга Scrypt, всего будет 84 миллиона монет.",
      ),
    ).toBeLessThan(0.5);
  });

  it("tells Russian from English, ticker and figures aside", () => {
    expect(
      languageIn("Ваш портфель за месяц упал на 1.25%: BTC, ETH, ADA."),
    ).toBe("ru");
    expect(languageIn("Your portfolio is down 1.25% this month.")).toBe("en");
    // Coin names outweigh the Russian words by letters.
    expect(
      languageIn(
        "По монетам за месяц:\n- Bitcoin (BTC): -6,38%\n- Ethereum (ETH): -6,38%\n- Cardano (ADA): -25,49%\n- Litecoin (LTC): -14,25%",
      ),
    ).toBe("ru");
    expect(
      languageIn(
        "Нет, LTC сейчас дешевле BTC.\n- Litecoin (LTC): 62\n- Bitcoin (BTC): 88 000",
      ),
    ).toBe("ru");
    expect(languageIn("42")).toBeNull();
  });

  it("flags the model's own markup and another script", () => {
    expect(garbageIn("</think>Your portfolio")).toBe(true);
    expect(
      garbageIn(
        "Let me pull that up.<tool_call>get_portfolio<arg_key>includeAmounts</arg_key>",
      ),
    ).toBe(true);
    expect(garbageIn("您的投资组合")).toBe(true);
    expect(garbageIn("Your portfolio — 87%")).toBe(false);
  });
});
