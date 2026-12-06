import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import type { PriceSeries } from "../../../shared/metrics/history.ts";
import {
  addDays,
  type MoneyContext,
  type TransactionEntry,
} from "../../../shared/metrics/ledger.ts";
import { decimal } from "../../../shared/money/decimal.ts";
import type { ChatData } from "../../../src/features/chat/chat-data.ts";
import { stepWords } from "../../../src/features/chat/step-words.ts";
import { chatTools, WITHHELD } from "../../../src/features/chat/tools.ts";
import { summarize } from "../../../src/features/portfolio/summary.ts";
import { buy, entries, sell, transferOut, USD } from "../metrics/fixtures.ts";

/*
 * The chat's tools on made-up data: the numbers they hand the model, and what
 * they keep back. Without `includeAmounts` no money value, quantity or note
 * may reach the model (CLAUDE.md, rule 5).
 */

const TODAY = "2026-11-21";

/** A price a day for the last `days` days, from `start` by `step` a day. */
function rising(
  start: number,
  step: number,
  days = 120,
): Record<string, number> {
  const prices: Record<string, number> = {};
  for (let day = days; day >= 0; day--) {
    prices[addDays(TODAY, -day)] = start + step * (days - day);
  }
  return prices;
}

function fakeData(
  records: TransactionEntry[],
  markets: Record<string, Record<string, number>>,
  money: MoneyContext = USD,
): ChatData {
  const seriesOf = (assetId: string): PriceSeries | null => {
    const prices = markets[assetId];
    return prices
      ? {
          currency: "USD",
          points: Object.entries(prices).map(([date, price]) => ({
            date,
            price: decimal(String(price)),
          })),
        }
      : null;
  };
  const quote = (assetId: string) => {
    const today = markets[assetId]?.[TODAY];
    return today === undefined
      ? null
      : { price: decimal(String(today)), currency: "USD" };
  };
  return {
    records,
    baseCurrency: money.baseCurrency,
    today: TODAY,
    money,
    quote,
    pricesAsOf: () => `${TODAY}T10:05:00.000Z`,
    assetOf: (assetId) => {
      const name = (assetId.split(":")[1] ?? assetId).toUpperCase();
      return { id: assetId, symbol: name.slice(0, 3), name };
    },
    summary: (period) =>
      Promise.resolve(
        summarize(records, {
          money,
          quote,
          history: seriesOf,
          period,
          today: TODAY,
        }),
      ),
    history: (assetId) => Promise.resolve(seriesOf(assetId)),
    quotes: () => Promise.resolve(),
    // Euros at 0.9 to the dollar; nothing else.
    exchangeRate: (from, to) =>
      Promise.resolve(
        from === to
          ? decimal("1")
          : from === "USD" && to === "EUR"
            ? decimal("0.9")
            : null,
      ),
  };
}

const RECORDS = entries(
  buy(addDays(TODAY, -100), "0.5", "60000", { note: "From my salary" }),
  buy(addDays(TODAY, -90), "4", "3000", {
    assetId: "crypto:ethereum",
    fee: "2.5",
  }),
  sell(addDays(TODAY, -20), "1", "3300", { assetId: "crypto:ethereum" }),
  transferOut(addDays(TODAY, -10), "0.1"),
);

// Bitcoin: 69,000 a month ago, 63,000 three months ago, 72,000 today
// (+4.35%, +14.29%). Ethereum: 2,820 a month ago, 2,760 today (−2.13%),
// falling every day, so its largest drop is the whole change. Held today:
// 0.4 BTC (28,800) and 3 ETH (8,280), 37,080 in all: shares 77.67% and 22.33%.
// Bitcoin cost 60,000 each: +20%. Ethereum 3,000.625 each, the fee included:
// 8,280 against 9,001.875, −8.02%.
const MARKETS = {
  "crypto:bitcoin": rising(60000, 100),
  "crypto:ethereum": rising(3000, -2),
};

/** A tool's result, as the model would get it (no streamed results here). */
async function run<INPUT, OUTPUT>(
  execute:
    | ((
        input: INPUT,
        options: never,
      ) => OUTPUT | PromiseLike<OUTPUT> | AsyncIterable<OUTPUT>)
    | undefined,
  input: INPUT,
  /** What the model was sent before this call. */
  messages: ModelMessage[] = [],
): Promise<OUTPUT> {
  if (!execute) throw new Error("The tool cannot run in the browser.");
  const result = await execute(input, {
    toolCallId: "call-1",
    messages,
  } as never);
  if (result && typeof result === "object" && Symbol.asyncIterator in result) {
    throw new Error("A streamed result was not expected.");
  }
  return result;
}

let asked = true;
const tools = chatTools(
  () => Promise.resolve(fakeData(RECORDS, MARKETS)),
  () => asked,
);

/** Every key anywhere in a tool's result. */
function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysOf);
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, inner]) => [
      key,
      ...keysOf(inner),
    ]);
  }
  return [];
}

const AMOUNT_KEYS = [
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
  "note",
];

describe("get_portfolio", () => {
  it("gives shares and changes, and no amount, unless asked", async () => {
    const result = await run(tools.get_portfolio.execute, { period: "1M" });
    const text = JSON.stringify(result);

    expect(keysOf(result).filter((key) => AMOUNT_KEYS.includes(key))).toEqual(
      [],
    );
    // Neither the quantities nor the user's words, under any name.
    expect(text).not.toMatch(/0\.4|"3"|salary/);
    expect(result).toMatchObject({
      period: { from: addDays(TODAY, -30), to: TODAY },
      holdings: [
        {
          id: "crypto:bitcoin",
          symbol: "BIT",
          share: 0.7767,
          priceChange: 0.0435,
          allTimeReturn: 0.2,
        },
        {
          id: "crypto:ethereum",
          symbol: "ETH",
          share: 0.2233,
          priceChange: -0.0213,
          allTimeReturn: -0.0802,
        },
      ],
    });
  });

  it("adds the amounts when asked, in the base currency", async () => {
    const result = await run(tools.get_portfolio.execute, {
      period: "1M",
      includeAmounts: true,
    });

    expect(result).toMatchObject({
      currency: "USD",
      total: "37080.00",
      holdings: [
        { id: "crypto:bitcoin", quantity: "0.4", averageCost: "60000" },
        { id: "crypto:ethereum", quantity: "3" },
      ],
    });
  });

  it("keeps the amounts back when the question does not ask for them", async () => {
    asked = false;
    const portfolio = await run(tools.get_portfolio.execute, {
      period: "1M",
      includeAmounts: true,
    });
    const transactions = await run(tools.list_transactions.execute, {
      includeAmounts: true,
    });
    asked = true;

    for (const result of [portfolio, transactions]) {
      expect(keysOf(result).filter((key) => AMOUNT_KEYS.includes(key))).toEqual(
        [],
      );
      expect(JSON.stringify(result)).not.toMatch(/0\.4|"3"|37080|salary/);
      // The model is told why, so that it does not say there are none.
      expect(result).toMatchObject({ amounts: WITHHELD });
    }
  });

  it("says so when there are no transactions", async () => {
    const empty = chatTools(
      () => Promise.resolve(fakeData([], MARKETS)),
      () => true,
    );

    expect(await run(empty.get_portfolio.execute, {})).toEqual({
      holdings: [],
      note: "The user has no transactions yet.",
    });
  });
});

describe("list_transactions", () => {
  it("lists days, kinds and prices, newest first, without quantities or notes", async () => {
    const result = await run(tools.list_transactions.execute, {});

    expect(keysOf(result).filter((key) => AMOUNT_KEYS.includes(key))).toEqual(
      [],
    );
    expect(JSON.stringify(result)).not.toMatch(/salary/);
    expect(result).toEqual({
      count: 4,
      transactions: [
        {
          day: addDays(TODAY, -10),
          type: "transfer_out",
          id: "crypto:bitcoin",
          symbol: "BIT",
        },
        {
          day: addDays(TODAY, -20),
          type: "sell",
          id: "crypto:ethereum",
          symbol: "ETH",
          price: "3300",
          currency: "USD",
        },
        {
          day: addDays(TODAY, -90),
          type: "buy",
          id: "crypto:ethereum",
          symbol: "ETH",
          price: "3000",
          currency: "USD",
        },
        {
          day: addDays(TODAY, -100),
          type: "buy",
          id: "crypto:bitcoin",
          symbol: "BIT",
          price: "60000",
          currency: "USD",
        },
      ],
    });
  });

  it("gives quantities and fees when asked, still no note, and filters", async () => {
    const result = await run(tools.list_transactions.execute, {
      assetId: "crypto:ethereum",
      from: addDays(TODAY, -95),
      limit: 1,
      includeAmounts: true,
    });

    expect(JSON.stringify(result)).not.toMatch(/salary|note/);
    expect(result).toEqual({
      count: 2,
      transactions: [expect.objectContaining({ type: "sell", quantity: "1" })],
    });
    const all = await run(tools.list_transactions.execute, {
      assetId: "crypto:ethereum",
      includeAmounts: true,
    });
    expect(all.transactions[1]).toMatchObject({
      type: "buy",
      quantity: "4",
      fee: "2.5",
      feeCurrency: "USD",
    });
  });
});

describe("market tools", () => {
  it("gives today's prices in the base currency, null when unknown", async () => {
    expect(
      await run(tools.get_prices.execute, {
        assetIds: ["crypto:bitcoin", "crypto:unknown"],
      }),
    ).toEqual({
      currency: "USD",
      // Today's prices can be up to an hour old: the model is told from when.
      asOf: `${TODAY}T10:05:00.000Z`,
      prices: [
        { id: "crypto:bitcoin", symbol: "BIT", price: "72000" },
        { id: "crypto:unknown", symbol: "UNK", price: null },
      ],
    });
  });

  it("gives prices in the base currency, at each day's rate", async () => {
    // 0.9 euros a dollar; the rate before last week is unknown.
    const euros = chatTools(
      () =>
        Promise.resolve(
          fakeData(RECORDS, MARKETS, {
            baseCurrency: "EUR",
            rate: (from, to, date) =>
              from === "USD" && to === "EUR" && date >= addDays(TODAY, -7)
                ? decimal("0.9")
                : null,
          }),
        ),
      () => true,
    );

    expect(
      await run(euros.get_prices.execute, { assetIds: ["crypto:bitcoin"] }),
    ).toMatchObject({
      currency: "EUR",
      prices: [{ id: "crypto:bitcoin", symbol: "BIT", price: "64800" }],
    });
    const history = await run(euros.get_price_history.execute, {
      assetId: "crypto:bitcoin",
      period: "1M",
    });
    expect(history).toMatchObject({
      currency: "EUR",
      from: addDays(TODAY, -7),
      high: "64800",
    });
  });

  it("gives a price history in at most 30 points, its first and last kept", async () => {
    const result = await run(tools.get_price_history.execute, {
      assetId: "crypto:bitcoin",
      period: "3M",
    });

    expect(result).toMatchObject({
      from: addDays(TODAY, -90),
      to: TODAY,
      change: 0.1429,
      high: "72000",
      low: "63000",
    });
    const points = "points" in result ? result.points : [];
    expect(points).toHaveLength(30);
    expect(points[0]).toEqual({ date: addDays(TODAY, -90), price: "63000" });
    expect(points.at(-1)).toEqual({ date: TODAY, price: "72000" });
  });

  it("takes All as since the coin's first transaction, or a year for one never held", async () => {
    const withLitecoin = chatTools(
      () =>
        Promise.resolve(
          fakeData(RECORDS, {
            ...MARKETS,
            "crypto:litecoin": rising(50, 0.1, 500),
          }),
        ),
      () => false,
    );
    const history = (assetId: string) =>
      run(withLitecoin.get_price_history.execute, { assetId, period: "All" });

    // 62,000 on the day of the first purchase, 72,000 today.
    expect(await history("crypto:bitcoin")).toMatchObject({
      from: addDays(TODAY, -100),
      change: 0.1613,
    });
    expect(await history("crypto:litecoin")).toMatchObject({
      from: addDays(TODAY, -365),
    });
    // Several coins start on the same day, the first of any of them.
    expect(
      await run(withLitecoin.compare_assets.execute, {
        assetIds: ["crypto:litecoin", "crypto:ethereum", "crypto:bitcoin"],
        period: "All",
      }),
    ).toMatchObject({ from: addDays(TODAY, -100) });
  });

  it("compares coins: change, volatility, drawdown and correlation", async () => {
    const result = await run(tools.compare_assets.execute, {
      assetIds: ["crypto:bitcoin", "crypto:ethereum"],
      period: "1M",
    });

    expect(result).toMatchObject({
      currency: "USD",
      coins: [
        { id: "crypto:bitcoin", change: 0.0435, maxDrawdown: 0 },
        { id: "crypto:ethereum", change: -0.0213, maxDrawdown: -0.0213 },
      ],
      correlations: [{ a: "crypto:bitcoin", b: "crypto:ethereum" }],
    });
  });
});

describe("calc_portfolio_metrics: risk flags", () => {
  it("flags a coin above half of the portfolio, with its figure and the mark", async () => {
    const result = await run(tools.calc_portfolio_metrics.execute, {
      period: "1M",
    });
    expect(result).toMatchObject({
      flags: [
        {
          kind: "concentration",
          symbol: "BIT",
          share: 0.7767,
          mark: 0.5,
          meaning:
            "BIT is 77.67% of the portfolio, above Keyworth's 50% mark for one coin: a move in it moves most of the portfolio.",
        },
      ],
      stablecoinShare: 0,
    });
  });
});

describe("calc_portfolio_metrics", () => {
  it("gives the portfolio's and each coin's change, and no amount", async () => {
    const result = await run(tools.calc_portfolio_metrics.execute, {
      period: "1M",
    });

    expect(keysOf(result).filter((key) => AMOUNT_KEYS.includes(key))).toEqual(
      [],
    );
    expect(result).toMatchObject({
      from: addDays(TODAY, -30),
      to: TODAY,
      holdings: [
        { id: "crypto:bitcoin", share: 0.7767, priceChange: 0.0435 },
        { id: "crypto:ethereum", share: 0.2233, priceChange: -0.0213 },
      ],
    });
    // The same figures as the portfolio page's: worked out in summary.test.ts.
    const { period } = await fakeData(RECORDS, MARKETS).summary("1M");
    expect(result).toMatchObject({
      change: Math.round((period.return ?? NaN) * 10_000) / 10_000,
      maxDrawdown: Math.round((period.maxDrawdown ?? NaN) * 10_000) / 10_000,
    });
  });
});

describe("the charts the tools draw", () => {
  const drawing = () => {
    const drawn = new Map<string, unknown>();
    const drawer = chatTools(
      () => Promise.resolve(fakeData(RECORDS, MARKETS)),
      () => true,
      (id, chart) => drawn.set(id, chart),
    );
    return { drawn, drawer };
  };

  it("draws the shares, a coin's prices, and the shares now and after", async () => {
    const { drawn, drawer } = drawing();
    await run(drawer.get_portfolio.execute, { period: "1M" });
    expect(drawn.get("call-1")).toEqual({
      kind: "shares",
      segments: [
        {
          id: "crypto:bitcoin",
          label: "BIT",
          share: expect.closeTo(0.7767, 3) as number,
          slot: 1,
        },
        {
          id: "crypto:ethereum",
          label: "ETH",
          share: expect.closeTo(0.2233, 3) as number,
          slot: 2,
        },
      ],
    });

    const history = await run(drawer.get_price_history.execute, {
      assetId: "crypto:bitcoin",
      period: "1M",
    });
    expect(drawn.get("call-1")).toMatchObject({
      kind: "price",
      symbol: "BIT",
      currency: "USD",
      period: "1M",
    });
    // The points drawn are the ones the model got.
    expect(
      (drawn.get("call-1") as { points: { price: number }[] }).points.map(
        ({ price }) => String(price),
      ),
    ).toEqual(
      (history as { points: { price: string }[] }).points.map(
        ({ price }) => price,
      ),
    );

    await run(
      drawer.simulate.execute,
      { prices: [{ assetId: "crypto:bitcoin", change: -0.3 }] },
      [{ role: "user", content: "What if Bitcoin falls 30%?" }],
    );
    expect(drawn.get("call-1")).toMatchObject({
      kind: "change",
      after: "After the what-if",
      later: [
        { id: "crypto:bitcoin", share: 0.7089, slot: 1 },
        { id: "crypto:ethereum", share: 0.2911, slot: 2 },
      ],
    });
  });

  it("sends the model nothing of a chart", async () => {
    const { drawer } = drawing();
    const result = await run(drawer.get_portfolio.execute, { period: "1M" });
    expect(keysOf(result)).not.toContain("slot");
    expect(keysOf(result)).not.toContain("segments");
  });
});

describe("get_coin_result", () => {
  it("gives a held coin's whole result as shares of what was put in", async () => {
    // Ethereum: 12,002.50 put in; 299.375 made on the one sold, 721.875
    // down on the three held: 422.50 down, −3.52%.
    const result = await run(tools.get_coin_result.execute, {
      assetId: "crypto:ethereum",
    });
    expect(result).toEqual({
      id: "crypto:ethereum",
      symbol: "ETH",
      firstDay: addDays(TODAY, -90),
      lastDay: addDays(TODAY, -20),
      buys: 1,
      sells: 1,
      held: true,
      result: -0.0352,
      realized: 0.0249,
      unrealized: -0.0601,
      meaning:
        "ETH, all its trades counted, brought -3.52% of the money put into it.",
    });
    expect(keysOf(result).filter((key) => AMOUNT_KEYS.includes(key))).toEqual(
      [],
    );
  });

  it("gives a coin sold off entirely, with amounts when asked", async () => {
    const sold = chatTools(
      () =>
        Promise.resolve(
          fakeData(
            entries(
              buy(addDays(TODAY, -60), "8", "140", {
                assetId: "crypto:solana",
              }),
              sell(addDays(TODAY, -30), "8", "180", {
                assetId: "crypto:solana",
              }),
            ),
            MARKETS,
          ),
        ),
      () => true,
    );
    expect(
      await run(sold.get_coin_result.execute, {
        assetId: "crypto:solana",
        includeAmounts: true,
      }),
    ).toMatchObject({
      held: false,
      result: 0.2857,
      realized: 0.2857,
      meaning:
        "SOL, all its trades counted, brought +28.57% of the money put into it: all of it realized, as it was sold off.",
      amountPutIn: "1120.00",
      realizedProfit: "320.00",
      profit: "320.00",
    });
    expect(
      await run(sold.get_coin_result.execute, { assetId: "crypto:cardano" }),
    ).toEqual({
      id: "crypto:cardano",
      symbol: "CAR",
      note: "The user never had this coin.",
    });
  });
});

describe("plan_rebalance", () => {
  const BTC = "crypto:bitcoin";
  const ETH = "crypto:ethereum";

  it("works out the trades to the user's target, in shares", async () => {
    // 28,800 and 8,280 to 18,540 each: 10,260 from Bitcoin to Ethereum.
    const result = await run(tools.plan_rebalance.execute, {
      targets: [
        { assetId: BTC, share: 0.5 },
        { assetId: ETH, share: 0.5 },
      ],
    });

    expect(result).toEqual({
      assumes:
        "What is sold pays for what is bought, at today's prices: the total stays the same. Fees and taxes are left out.",
      coins: [
        {
          id: BTC,
          symbol: "BIT",
          shareNow: 0.7767,
          shareAfter: 0.5,
          trade: "sell",
          tradeOfPortfolio: 0.2767,
          tradeOfHolding: 0.3563,
          meaning: "Sell 35.63% of the BIT held (27.67% of the portfolio).",
        },
        {
          id: ETH,
          symbol: "ETH",
          shareNow: 0.2233,
          shareAfter: 0.5,
          trade: "buy",
          tradeOfPortfolio: 0.2767,
          tradeOfHolding: 1.2391,
          meaning:
            "Buy ETH for 27.67% of the portfolio: the ETH held grows by 123.91%.",
        },
      ],
    });
    expect(keysOf(result).filter((key) => AMOUNT_KEYS.includes(key))).toEqual(
      [],
    );
  });

  it("adds values and quantities only when the question asks", async () => {
    const targets = [{ assetId: BTC, share: 0.5, bound: "at_most" as const }];
    expect(
      await run(tools.plan_rebalance.execute, {
        targets,
        includeAmounts: true,
      }),
    ).toMatchObject({
      currency: "USD",
      total: "37080.00",
      coins: [
        { trade: "sell", tradeValue: "10260.00", tradeQuantity: "0.142500" },
        { trade: "buy", tradeValue: "10260.00", tradeQuantity: "3.71739" },
      ],
    });

    asked = false;
    const withheld = await run(tools.plan_rebalance.execute, {
      targets,
      includeAmounts: true,
    });
    asked = true;
    expect(keysOf(withheld).filter((key) => AMOUNT_KEYS.includes(key))).toEqual(
      [],
    );
    expect(withheld).toMatchObject({ amounts: WITHHELD });
  });

  it("puts the rest into a coin only when the user named it", async () => {
    // Inside another word is not naming it: "USDT" does not name "USD".
    expect(
      await run(
        tools.plan_rebalance.execute,
        {
          targets: [{ assetId: BTC, share: 0.5 }],
          restInto: "crypto:usd-coin",
        },
        [{ role: "user", content: "Bitcoin at most 50%, the rest in USDT" }],
      ),
    ).toHaveProperty("error");
    const asking = (content: string): ModelMessage[] => [
      { role: "user", content },
    ];
    const targets = [{ assetId: BTC, share: 0.5 }];
    expect(
      await run(
        tools.plan_rebalance.execute,
        { targets, restInto: "crypto:usd-coin" },
        asking("Bitcoin at most 50%. What do I sell?"),
      ),
    ).toEqual({
      error:
        "restInto is only for a coin the user named for the rest. Leave it out: what is left is spread over the other coins.",
    });
    expect(
      await run(
        tools.plan_rebalance.execute,
        { targets, restInto: "crypto:usd-coin" },
        asking("Bitcoin at most 50%, the rest in usd-coin."),
      ),
    ).toMatchObject({
      coins: [
        { id: BTC, trade: "sell" },
        { id: ETH, trade: "none" },
        {
          id: "crypto:usd-coin",
          trade: "buy",
          meaning: "Buy USD for 27.67% of the portfolio.",
        },
      ],
    });
  });

  it("says why a target cannot be met, and leaves a coin within it alone", async () => {
    expect(
      await run(tools.plan_rebalance.execute, {
        targets: [
          { assetId: BTC, share: 0.8 },
          { assetId: ETH, share: 0.3 },
        ],
      }),
    ).toEqual({
      error: "The targets add up to more than the whole portfolio.",
    });
    expect(
      await run(tools.plan_rebalance.execute, {
        targets: [{ assetId: BTC, share: 0.9, bound: "at_most" }],
      }),
    ).toMatchObject({
      coins: [
        { id: BTC, shareAfter: 0.7767, trade: "none" },
        { id: ETH, shareAfter: 0.2233, trade: "none" },
      ],
    });
  });
});

describe("simulate", () => {
  const BTC = "crypto:bitcoin";
  const ETH = "crypto:ethereum";
  const asking = (content: string): ModelMessage[] => [
    { role: "user", content },
  ];

  it("works out a fall, in shares and changes", async () => {
    // Bitcoin 28,800 to 20,160: 28,440 in all, 23.30% less.
    const result = await run(
      tools.simulate.execute,
      { prices: [{ assetId: BTC, change: -0.3 }] },
      asking("What if Bitcoin falls 30%?"),
    );
    expect(result).toEqual({
      assumes:
        "Prices move first, then the sales at the new prices, then the purchases. A sale's money leaves the portfolio unless it buys a coin. Fees and taxes are left out. A scenario, not a forecast.",
      valueChange: -0.233,
      fromPrices: -0.233,
      meaning: "The price moves change the portfolio's value by -23.3%.",
      coins: [
        {
          id: BTC,
          symbol: "BIT",
          shareNow: 0.7767,
          shareAfter: 0.7089,
          valueChange: -0.3,
        },
        {
          id: ETH,
          symbol: "ETH",
          shareNow: 0.2233,
          shareAfter: 0.2911,
          valueChange: 0,
        },
      ],
    });
    expect(keysOf(result).filter((key) => AMOUNT_KEYS.includes(key))).toEqual(
      [],
    );
  });

  it("sells, and buys for the user's own amount only", async () => {
    expect(
      await run(
        tools.simulate.execute,
        { sales: [{ assetId: ETH, part: 0.5 }] },
        asking("What if I sell half my Ethereum?"),
      ),
    ).toMatchObject({
      // 4,140 of 37,080 leaves.
      valueChange: -0.1117,
      takenOut: 0.1117,
      meaning: "The sales take 11.17% of it out: money leaving, not a loss.",
    });
    expect(
      await run(
        tools.simulate.execute,
        { purchases: [{ assetId: ETH, amount: 1000 }] },
        asking("What if I buy more Ethereum?"),
      ),
    ).toEqual({
      error:
        "Not worked out: 1000 is in no user message or tool result of this conversation. Ask the user for the amount.",
    });
    expect(
      await run(
        tools.simulate.execute,
        { purchases: [{ assetId: ETH, amount: 1000 }], includeAmounts: true },
        asking("What if I buy Ethereum for $1000? How much would it be worth?"),
      ),
    ).toMatchObject({
      total: "37080.00",
      totalAfter: "38080.00",
      putIn: 0.027,
      meaning: "The purchases put in 2.7% of new money: not a gain.",
    });
  });

  it("puts a sale's money into a coin only when the user named it", async () => {
    expect(
      await run(
        tools.simulate.execute,
        { sales: [{ assetId: BTC, part: 0.5, into: ETH }] },
        asking("What if I sell half my Bitcoin?"),
      ),
    ).toEqual({
      error:
        "A sale's into is only for a coin the user named for the money. Leave it out: the money leaves the portfolio.",
    });
  });
});

describe("calculate", () => {
  // As the model would have them: a question, then today's prices.
  const conversation: ModelMessage[] = [
    {
      role: "user",
      content: "Is LTC more expensive than BTC? By how much in %?",
    },
    {
      role: "assistant",
      content: [
        {
          type: "tool-call",
          toolCallId: "call-0",
          toolName: "get_prices",
          // The model's own input is not a source of figures.
          input: { assetIds: ["crypto:litecoin"], guess: 123.45 },
        },
      ],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "call-0",
          toolName: "get_prices",
          output: {
            type: "json",
            value: {
              prices: [
                { symbol: "LTC", price: "62" },
                { symbol: "BTC", price: "88000.37" },
              ],
              share: 0.6593,
            },
          },
        },
      ],
    },
  ];
  const calculate = (
    operation: "difference" | "ratio" | "percent_change" | "sum",
    numbers: number[],
  ) => run(tools.calculate.execute, { operation, numbers }, conversation);

  it("computes exactly with the figures the conversation holds", async () => {
    expect(await calculate("percent_change", [62, 88000.37])).toEqual({
      from: 62,
      to: 88000.37,
      percentChange: 141836.08,
      times: 1419.3608,
      meaning: "88000.37 is 141836.08% more than 62: 1419.3608 times as much.",
    });
    expect(await calculate("percent_change", [88000.37, 62])).toMatchObject({
      percentChange: -99.93,
      meaning: "62 is 99.93% less than 88000.37: 0.00070454249 times as much.",
    });
    expect(await calculate("ratio", [88000.37, 62])).toEqual({
      of: [88000.37, 62],
      ratio: 1419.3608,
      meaning: "88000.37 is 1419.3608 times 62.",
    });
    expect(await calculate("difference", [88000.37, 62])).toEqual({
      of: [88000.37, 62],
      difference: 87938.37,
    });
    // A share given as a percentage, and a whole number to divide by.
    expect(await calculate("sum", [65.93, 2])).toEqual({
      of: [65.93, 2],
      sum: 67.93,
    });
  });

  it("refuses a figure no tool and no question gave", async () => {
    expect(await calculate("difference", [88000.37, 123.45])).toEqual({
      error:
        "Not computed: 123.45 is in no tool result or user message of this conversation. Get it from a tool first.",
    });
    expect(await calculate("ratio", [62, 0])).toEqual({
      error: "Not computed: it would divide by zero.",
    });
    expect(await calculate("difference", [62, 88000.37, 2])).toEqual({
      error:
        "Not computed: difference, ratio and percent_change take exactly two numbers.",
    });
  });
});

describe("convert_currency", () => {
  const seen: ModelMessage[] = [
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "call-0",
          toolName: "get_prices",
          output: {
            type: "json",
            value: { currency: "USD", prices: [{ price: "88000.37" }] },
          },
        },
      ],
    },
  ];
  const convert = (amount: number, from: string, to: string) =>
    run(tools.convert_currency.execute, { amount, from, to }, seen);

  it("converts a figure from the conversation at the latest rate", async () => {
    expect(await convert(88000.37, "USD", "EUR")).toEqual({
      amount: 88000.37,
      from: "USD",
      to: "EUR",
      rate: 0.9,
      converted: 79200.33,
      meaning: "88000.37 USD is 79200.33 EUR at 1 USD = 0.9 EUR.",
    });
  });

  it("refuses a figure from nowhere, an unknown currency and a missing rate", async () => {
    expect(await convert(12345.67, "USD", "EUR")).toEqual({
      error:
        "Not converted: 12345.67 is in no tool result or user message of this conversation. Get it from a tool first.",
    });
    expect(await convert(88000.37, "USD", "XYZ")).toEqual({
      error: "Not converted: Keyworth has no rates for XYZ.",
    });
    expect(await convert(88000.37, "USD", "GEL")).toEqual({
      error: "Not converted: no rate is available now.",
    });
  });
});

describe("the steps line", () => {
  it("says the amounts stayed on the device unless asked for", () => {
    expect(stepWords("get_portfolio", { period: "1M" }).detail).toBe(
      "Shares and changes. Amounts stayed on this device.",
    );
    expect(stepWords("get_portfolio", { includeAmounts: true }).detail).toBe(
      "Amounts included, as you asked.",
    );
    expect(stepWords("list_transactions", {}).detail).toMatch(
      /Quantities and notes stayed on this device/,
    );
    expect(stepWords("calc_portfolio_metrics", { period: "1W" }).label).toBe(
      "Calculated the week",
    );
    expect(stepWords("plan_rebalance", {}).detail).toBe(
      "Shares of the portfolio. Amounts stayed on this device.",
    );
    expect(stepWords("simulate", {}).label).toBe("Worked out your what-if");
    expect(stepWords("convert_currency", {}).label).toBe(
      "Converted a currency",
    );
    expect(stepWords("calculate", { operation: "sum" }).detail).toMatch(
      /figures already in this chat/,
    );
  });
});
