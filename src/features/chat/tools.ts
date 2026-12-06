import { tool } from "ai";
import { arithmetic, decimalOf } from "../../../shared/metrics/arithmetic.ts";
import { coinResult } from "../../../shared/metrics/coin-result.ts";
import { riskFlags } from "../../../shared/metrics/flags.ts";
import { isTrade, rebalance } from "../../../shared/metrics/rebalance.ts";
import { simulate } from "../../../shared/metrics/scenario.ts";
import type {
  PricePoint,
  PriceSeries,
} from "../../../shared/metrics/history.ts";
import {
  addDays,
  type MoneyContext,
  utcDate,
} from "../../../shared/metrics/ledger.ts";
import {
  correlation,
  growthIndex,
  maxDrawdown,
  periodReturn,
  priceReturns,
  volatility,
} from "../../../shared/metrics/risk.ts";
import {
  type Decimal,
  decimal,
  toNumber,
  ZERO,
} from "../../../shared/money/decimal.ts";
import { CHAT_TOOLS } from "../../../shared/schemas/chat-tools.ts";
import {
  FIAT_CURRENCIES,
  STABLECOINS,
} from "../../../shared/schemas/currencies.ts";
import { firstDaysOf } from "../portfolio/inputs.ts";
import { type Period, periodStart } from "../portfolio/summary.ts";
import { searchCoins } from "../transactions/market.ts";
import type { ChatData } from "./chat-data.ts";
import {
  type AnswerChartData,
  laterSegments,
  segmentsOf,
  slotsOf,
} from "./charts.ts";
import { isSeen, numbersSeen, userText } from "./figures.ts";

/*
 * The chat's tools, run in the browser on the decrypted data: thin wrappers
 * around what the portfolio and transactions pages already compute
 * (`summarize`, shared/metrics). The model only explains the numbers they
 * return (CLAUDE.md, rule 7).
 *
 * Minimization (rule 5): shares, percentages, changes and market prices by
 * default. Money values and quantities only with `includeAmounts`, and only
 * when the question itself asks for them (amounts.ts): the model is told so too,
 * but does not always keep to it. Notes, which are the user's own words, never
 * go to the model.
 */

const ONE = decimal("1");
const HUNDRED = decimal("100");

/** A coin's prices when no transaction of it sets the start: a year back. */
const COIN_DAYS = 365;
/** Points of a price history the model gets: enough to describe its shape. */
const HISTORY_POINTS = 30;
const SEARCH_RESULTS = 8;
const DEFAULT_TRANSACTIONS = 20;

/** 0.04213 → 0.0421: four places are enough for a percentage to one decimal. */
const ratio = (value: number | null | undefined): number | null =>
  value === null || value === undefined || !Number.isFinite(value)
    ? null
    : Math.round(value * 10_000) / 10_000;

const money = (amount: Decimal | null | undefined): string | null =>
  amount ? amount.toFixed(2) : null;

/** Six significant digits: a coin can be worth a fraction of a cent. */
const price = (amount: Decimal | null | undefined): string | null =>
  amount ? String(Number(amount.toPrecision(6))) : null;

/** One unit of a currency in the base currency on a day; null when unknown. */
const rateOf = (money: MoneyContext, currency: string, date: string) =>
  currency === money.baseCurrency
    ? ONE
    : money.rate(currency, money.baseCurrency, date);

/** A price series in the base currency, leaving out days without a rate. */
function inBase(series: PriceSeries, money: MoneyContext) {
  return series.points.flatMap(({ date, price: value }): PricePoint[] => {
    const factor = rateOf(money, series.currency, date);
    return factor ? [{ date, price: value.times(factor) }] : [];
  });
}

/** A coin's prices from a day, in the base currency. */
async function pricesFrom(
  data: ChatData,
  assetId: string,
  from: string,
): Promise<PricePoint[]> {
  const series = await data.history(assetId, from);
  return series
    ? inBase(series, data.money).filter(({ date }) => date >= from)
    : [];
}

/** The change from the first point to the last. */
function changeOf(points: readonly PricePoint[]): number | null {
  return points.length < 2 ? null : periodReturn(priceReturns(points));
}

/** At most `count` points, evenly spread, the first and the last kept. */
function sample<T>(points: readonly T[], count: number): T[] {
  if (points.length <= count) return [...points];
  const step = (points.length - 1) / (count - 1);
  return Array.from(
    { length: count },
    (_, index) => points[Math.round(index * step)] as T,
  );
}

/**
 * Where coins' prices start: "All" is since the first transaction of any of
 * them, or a year back for coins the user never had.
 */
function coinStart(
  data: ChatData,
  period: Period,
  assetIds: readonly string[],
): string {
  const yearBack = addDays(data.today, -COIN_DAYS);
  if (period !== "All") return periodStart(period, yearBack, data.today);
  const firstDays = firstDaysOf(data.records);
  const days = assetIds.flatMap((id) => firstDays.get(id) ?? []).sort();
  return days[0] ?? yearBack;
}

/** In place of the amounts the model asked for and the user did not. */
export const WITHHELD =
  "Not sent: the user's latest message does not ask for amounts. Answer with shares and changes.";

/** Why a rebalancing has no answer, as the model is told. */
const NOT_REBALANCED = {
  empty: "Nothing to rebalance: no coin held has a price today.",
  twice: "A coin is named twice in the targets.",
  over: "The targets add up to more than the whole portfolio.",
  nothing_left:
    "The targets leave part of the portfolio to no coin: name the coins that should take it, or set restInto.",
  rest_named: "restInto is one of the targets: name it in one place only.",
  rest_short:
    "The coins not named already hold more than the targets leave for them: lower a target or name those coins.",
  rest_unnamed:
    "restInto is only for a coin the user named for the rest. Leave it out: what is left is spread over the other coins.",
} as const;

const LETTER_OR_DIGIT = /[\p{L}\d]/u;

/** Whether the text holds the phrase as words of its own, not inside one. */
function holds(text: string, phrase: string): boolean {
  const haystack = text.toLowerCase();
  const needle = phrase.trim().toLowerCase();
  if (needle === "") return false;
  for (
    let at = haystack.indexOf(needle);
    at !== -1;
    at = haystack.indexOf(needle, at + 1)
  ) {
    const before = haystack[at - 1] ?? " ";
    const after = haystack[at + needle.length] ?? " ";
    if (!LETTER_OR_DIGIT.test(before) && !LETTER_OR_DIGIT.test(after)) {
      return true;
    }
  }
  return false;
}

/** Whether the user's own words name the coin, by ticker, name or id. */
const named = (
  text: string,
  coin: { id: string; symbol: string; name: string },
) =>
  [coin.symbol, coin.name, coin.id.split(":")[1] ?? ""].some((each) =>
    holds(text, each),
  );

/** "0.2416" → "24.16%". */
const percent = (share: number | null) =>
  `${String(Math.round((share ?? 0) * 10_000) / 100)}%`;

const REBALANCE_ASSUMES =
  "What is sold pays for what is bought, at today's prices: the total stays the same. Fees and taxes are left out.";

const SIMULATE_ASSUMES =
  "Prices move first, then the sales at the new prices, then the purchases. A sale's money leaves the portfolio unless it buys a coin. Fees and taxes are left out. A scenario, not a forecast.";

const NOT_SIMULATED = {
  empty: "Nothing to work out: no coin held has a price today.",
  not_held: "A sale names a coin the portfolio does not hold.",
  twice: "A coin is named twice in the prices or the sales.",
  into_unnamed:
    "A sale's into is only for a coin the user named for the money. Leave it out: the money leaves the portfolio.",
} as const;

const CURRENCIES = new Set(FIAT_CURRENCIES.map(([code]) => code));

/** Eight significant digits: more than any figure here is known to. */
const computed = (value: Decimal) => Number(value.toPrecision(8));

/** The tools, reading the data afresh at each call (it is cached). */
export function chatTools(
  load: () => Promise<ChatData>,
  /** Whether the latest question asks for amounts. */
  amountsAsked: () => boolean,
  /**
   * A chart for the page, beside the result: never sent to the model
   * (charts.ts). By the call's id, so an answer shows its last one.
   */
  drew: (toolCallId: string, chart: AnswerChartData) => void = () => undefined,
) {
  const symbolOf = (data: ChatData) => (assetId: string) =>
    data.assetOf(assetId).symbol;
  const drawShares = (
    toolCallId: string,
    data: ChatData,
    allocation: Parameters<typeof segmentsOf>[0],
  ) => {
    if (allocation.length > 0) {
      drew(toolCallId, {
        kind: "shares",
        segments: segmentsOf(allocation, symbolOf(data)),
      });
    }
  };
  /** Draws the points the model gets, and passes them on unchanged. */
  const drawPrices = <P extends { date: string; price: string | null }>(
    toolCallId: string,
    coin: { symbol: string; currency: string; period: Period },
    points: P[],
  ): P[] => {
    const known = points.flatMap(({ date, price: value }) =>
      value === null ? [] : [{ date, price: Number(value) }],
    );
    if (known.length > 1)
      drew(toolCallId, { kind: "price", ...coin, points: known });
    return points;
  };
  return {
    search_asset: tool({
      ...CHAT_TOOLS.search_asset,
      execute: async ({ query }) => {
        const coins = await searchCoins(query);
        return {
          coins: coins
            .slice(0, SEARCH_RESULTS)
            .map(({ id, symbol, name }) => ({ id, symbol, name })),
        };
      },
    }),

    get_portfolio: tool({
      ...CHAT_TOOLS.get_portfolio,
      execute: async (
        { period = "1M", includeAmounts: wanted = false },
        { toolCallId },
      ) => {
        const includeAmounts = wanted && amountsAsked();
        const data = await load();
        if (data.records.length === 0) {
          return { holdings: [], note: "The user has no transactions yet." };
        }
        const summary = await data.summary(period);
        drawShares(toolCallId, data, summary.allocation);
        const holdings = await Promise.all(
          summary.holdings.map(async (holding) => {
            const { symbol, name } = data.assetOf(holding.assetId);
            const points = await pricesFrom(
              data,
              holding.assetId,
              summary.period.from,
            );
            return {
              id: holding.assetId,
              symbol,
              name,
              share: ratio(holding.share),
              priceChange: ratio(changeOf(points)),
              allTimeReturn: ratio(holding.unrealizedReturn),
              ...(includeAmounts && {
                quantity: holding.quantity.toString(),
                value: money(holding.value),
                averageCost: price(holding.averageCost),
                unrealizedProfit: money(holding.unrealizedPnl),
              }),
            };
          }),
        );
        return {
          period: {
            from: summary.period.from,
            to: summary.period.to,
            change: ratio(summary.period.return),
          },
          holdings,
          ...(wanted && !includeAmounts && { amounts: WITHHELD }),
          ...(includeAmounts && {
            currency: data.baseCurrency,
            total: money(summary.total),
            gain: money(summary.period.gain),
            allTimeProfit: money(summary.allTimeProfit),
          }),
          ...(!summary.complete && {
            note: "Some coins have no price today: they are left out of the shares.",
          }),
        };
      },
    }),

    list_transactions: tool({
      ...CHAT_TOOLS.list_transactions,
      execute: async ({
        assetId,
        from,
        to,
        limit = DEFAULT_TRANSACTIONS,
        includeAmounts: wanted = false,
      }) => {
        const includeAmounts = wanted && amountsAsked();
        const data = await load();
        const matching = data.records
          .filter(({ value }) => {
            const day = utcDate(value.executedAt);
            return (
              (assetId === undefined || value.assetId === assetId) &&
              (from === undefined || day >= from) &&
              (to === undefined || day <= to)
            );
          })
          .sort((a, b) => (a.value.executedAt < b.value.executedAt ? 1 : -1));
        return {
          count: matching.length,
          ...(wanted && !includeAmounts && { amounts: WITHHELD }),
          transactions: matching.slice(0, limit).map(({ value }) => {
            const { symbol } = data.assetOf(value.assetId);
            const base = {
              day: utcDate(value.executedAt),
              type: value.type,
              id: value.assetId,
              symbol,
            };
            switch (value.type) {
              case "buy":
              case "sell":
                return {
                  ...base,
                  price: value.price,
                  currency: value.priceCurrency,
                  ...(includeAmounts && {
                    quantity: value.quantity,
                    ...(value.fee !== undefined && {
                      fee: value.fee,
                      feeCurrency: value.feeCurrency ?? value.priceCurrency,
                    }),
                  }),
                };
              case "transfer_in":
              case "income":
                return {
                  ...base,
                  price: value.price,
                  currency: value.priceCurrency,
                  ...(includeAmounts && { quantity: value.quantity }),
                };
              case "transfer_out":
                return {
                  ...base,
                  ...(includeAmounts && { quantity: value.quantity }),
                };
              case "split":
                return { ...base, ratio: value.ratio };
            }
          }),
        };
      },
    }),

    get_prices: tool({
      ...CHAT_TOOLS.get_prices,
      execute: async ({ assetIds }) => {
        const data = await load();
        await data.quotes(assetIds);
        return {
          currency: data.baseCurrency,
          asOf: data.pricesAsOf(),
          prices: assetIds.map((assetId) => {
            const quote = data.quote(assetId);
            const rate =
              quote && rateOf(data.money, quote.currency, data.today);
            return {
              id: assetId,
              symbol: data.assetOf(assetId).symbol,
              price: quote && rate ? price(quote.price.times(rate)) : null,
            };
          }),
        };
      },
    }),

    get_price_history: tool({
      ...CHAT_TOOLS.get_price_history,
      execute: async ({ assetId, period }, { toolCallId }) => {
        const data = await load();
        const points = await pricesFrom(
          data,
          assetId,
          coinStart(data, period, [assetId]),
        );
        const { symbol } = data.assetOf(assetId);
        if (points.length === 0) {
          return { id: assetId, symbol, error: "No prices for this coin." };
        }
        const values = points.map(({ price: value }) => toNumber(value));
        return {
          id: assetId,
          symbol,
          currency: data.baseCurrency,
          from: points[0]?.date,
          to: points.at(-1)?.date,
          change: ratio(changeOf(points)),
          high: price(points[values.indexOf(Math.max(...values))]?.price),
          low: price(points[values.indexOf(Math.min(...values))]?.price),
          points: drawPrices(
            toolCallId,
            { symbol, currency: data.baseCurrency, period },
            sample(points, HISTORY_POINTS).map(({ date, price: value }) => ({
              date,
              price: price(value),
            })),
          ),
        };
      },
    }),

    calc_portfolio_metrics: tool({
      ...CHAT_TOOLS.calc_portfolio_metrics,
      execute: async ({ period }, { toolCallId }) => {
        const data = await load();
        if (data.records.length === 0) {
          return { note: "The user has no transactions yet." };
        }
        const summary = await data.summary(period);
        drawShares(toolCallId, data, summary.allocation);
        const holdings = await Promise.all(
          summary.holdings.map(async (holding) => ({
            id: holding.assetId,
            symbol: data.assetOf(holding.assetId).symbol,
            share: ratio(holding.share),
            priceChange: ratio(
              changeOf(
                await pricesFrom(data, holding.assetId, summary.period.from),
              ),
            ),
          })),
        );
        const symbolOf = (assetId: string) => data.assetOf(assetId).symbol;
        // Each flag with its figure and Keyworth's mark, and a sentence that
        // says both: a judgment the model can quote, not one it makes.
        const flags = riskFlags(
          summary.holdings.map(({ assetId, share, unrealizedReturn }) => ({
            assetId,
            share,
            allTimeReturn: unrealizedReturn,
          })),
          summary.period.maxDrawdown,
        ).map((flag) => {
          switch (flag.kind) {
            case "concentration":
              return {
                kind: flag.kind,
                symbol: symbolOf(flag.assetId),
                share: ratio(flag.share),
                mark: flag.mark,
                meaning: `${symbolOf(flag.assetId)} is ${percent(ratio(flag.share))} of the portfolio, above Keyworth's ${percent(flag.mark)} mark for one coin: a move in it moves most of the portfolio.`,
              };
            case "large_loss":
              return {
                kind: flag.kind,
                symbol: symbolOf(flag.assetId),
                allTimeReturn: ratio(flag.allTimeReturn),
                mark: flag.mark,
                meaning: `${symbolOf(flag.assetId)} is ${percent(ratio(flag.allTimeReturn))} against what it cost, past Keyworth's ${percent(flag.mark)} mark for a large loss.`,
              };
            case "deep_drawdown":
              return {
                kind: flag.kind,
                drawdown: ratio(flag.drawdown),
                mark: flag.mark,
                meaning: `Over the period the portfolio fell ${percent(ratio(flag.drawdown))} from a peak, past Keyworth's ${percent(flag.mark)} mark.`,
              };
          }
        });
        const stable = new Set<string>(STABLECOINS);
        const stablecoinShare = summary.holdings
          .filter(({ assetId }) => stable.has(symbolOf(assetId).toUpperCase()))
          .reduce((sum, { share }) => sum + (share ?? 0), 0);
        return {
          from: summary.period.from,
          to: summary.period.to,
          change: ratio(summary.period.return),
          maxDrawdown: ratio(summary.period.maxDrawdown),
          volatility: ratio(summary.period.volatility),
          holdings,
          flags,
          stablecoinShare: ratio(stablecoinShare),
        };
      },
    }),

    compare_assets: tool({
      ...CHAT_TOOLS.compare_assets,
      execute: async ({ assetIds, period }) => {
        const data = await load();
        const from = coinStart(data, period, assetIds);
        const series = await Promise.all(
          assetIds.map((assetId) => pricesFrom(data, assetId, from)),
        );
        const coins = assetIds.map((assetId, index) => {
          const points = series[index] ?? [];
          const returns = priceReturns(points);
          return {
            id: assetId,
            symbol: data.assetOf(assetId).symbol,
            change: ratio(changeOf(points)),
            volatility: ratio(volatility(returns)),
            maxDrawdown:
              returns.length === 0
                ? null
                : ratio(maxDrawdown(growthIndex(returns))),
          };
        });
        const correlations = assetIds.flatMap((a, i) =>
          assetIds.slice(i + 1).map((b, j) => ({
            a,
            b,
            value: ratio(correlation(series[i] ?? [], series[i + 1 + j] ?? [])),
          })),
        );
        return {
          currency: data.baseCurrency,
          from,
          to: data.today,
          coins,
          correlations,
        };
      },
    }),

    get_coin_result: tool({
      ...CHAT_TOOLS.get_coin_result,
      execute: async ({ assetId, includeAmounts: wanted = false }) => {
        const includeAmounts = wanted && amountsAsked();
        const data = await load();
        const { symbol } = data.assetOf(assetId);
        const result = coinResult(data.records, assetId, data.money);
        if (!result) {
          return { id: assetId, symbol, note: "The user never had this coin." };
        }
        const held = result.quantity.gt(ZERO);
        const unrealized = held
          ? ((await data.summary("1W")).holdings.find(
              (each) => each.assetId === assetId,
            )?.unrealizedPnl ?? null)
          : ZERO;
        const { putIn, realizedPnl, income } = result;
        const profit =
          realizedPnl && income && unrealized
            ? realizedPnl.plus(income).plus(unrealized)
            : null;
        const of = (part: Decimal | null) =>
          part && putIn?.gt(ZERO) ? ratio(toNumber(part.div(putIn))) : null;
        const share = of(profit);
        const soldOff = !held && result.sells > 0;
        return {
          id: assetId,
          symbol,
          firstDay: result.firstDay,
          lastDay: result.lastDay,
          buys: result.buys,
          sells: result.sells,
          held,
          result: share,
          realized: of(realizedPnl),
          ...(held && { unrealized: of(unrealized) }),
          ...(income?.gt(ZERO) && { income: of(income) }),
          meaning:
            share === null
              ? `No result for ${symbol} as a share: ${putIn?.gt(ZERO) ? "a price or a rate is missing" : "nothing was bought, only received"}.`
              : `${symbol}, all its trades counted, brought ${share > 0 ? "+" : ""}${percent(share)} of the money put into it${soldOff ? ": all of it realized, as it was sold off" : ""}.`,
          ...(wanted && !includeAmounts && { amounts: WITHHELD }),
          ...(includeAmounts && {
            currency: data.baseCurrency,
            amountPutIn: money(putIn),
            realizedProfit: money(realizedPnl),
            ...(held && { unrealizedProfit: money(unrealized) }),
            incomeValue: money(income),
            profit: money(profit),
          }),
        };
      },
    }),

    plan_rebalance: tool({
      ...CHAT_TOOLS.plan_rebalance,
      execute: async (
        { targets, restInto, includeAmounts: wanted = false },
        { messages, toolCallId },
      ) => {
        const includeAmounts = wanted && amountsAsked();
        const data = await load();
        if (data.records.length === 0) {
          return { note: "The user has no transactions yet." };
        }
        // Where the money goes is the user's choice: the model picking a coin
        // for it would be a recommendation.
        if (
          restInto !== undefined &&
          !named(userText(messages), data.assetOf(restInto))
        ) {
          return { error: NOT_REBALANCED.rest_unnamed };
        }
        // The period does not matter here: today's values are the same in each.
        const summary = await data.summary("1W");
        const held = summary.holdings.flatMap(({ assetId, value, quantity }) =>
          value?.gt(ZERO) ? [{ assetId, value, quantity }] : [],
        );
        const result = rebalance(
          held,
          targets.map(({ assetId, share, bound = "exactly" }) => ({
            assetId,
            share: decimalOf(share),
            bound,
          })),
          restInto,
        );
        if (!result.ok) return { error: NOT_REBALANCED[result.reason] };
        const { total } = result;
        // A coin bought from nothing needs today's price for its quantity.
        const unheld = result.coins
          .map(({ assetId }) => assetId)
          .filter((id) => !held.some(({ assetId }) => assetId === id));
        if (includeAmounts && unheld.length > 0) await data.quotes(unheld);
        const coins = result.coins.map(({ assetId, before, after }) => {
          const move = after.minus(before);
          const trade = !isTrade(move, total)
            ? "none"
            : move.gt(ZERO)
              ? "buy"
              : "sell";
          const holding = held.find((each) => each.assetId === assetId);
          const quote = data.quote(assetId);
          const rate = quote && rateOf(data.money, quote.currency, data.today);
          const unitPrice = holding
            ? holding.value.div(holding.quantity)
            : quote && rate
              ? quote.price.times(rate)
              : null;
          const { symbol } = data.assetOf(assetId);
          const ofPortfolio = ratio(toNumber(move.abs().div(total)));
          const ofHolding = holding
            ? ratio(toNumber(move.abs().div(before)))
            : null;
          // A sentence for each trade: the development model read "buy
          // 187% of the holding" as "it grows by 87%".
          const meaning =
            trade === "sell"
              ? after.eq(ZERO)
                ? `Sell all the ${symbol} held (${percent(ofPortfolio)} of the portfolio).`
                : `Sell ${percent(ofHolding)} of the ${symbol} held (${percent(ofPortfolio)} of the portfolio).`
              : trade === "buy"
                ? holding
                  ? `Buy ${symbol} for ${percent(ofPortfolio)} of the portfolio: the ${symbol} held grows by ${percent(ofHolding)}.`
                  : `Buy ${symbol} for ${percent(ofPortfolio)} of the portfolio.`
                : null;
          return {
            id: assetId,
            symbol,
            shareNow: ratio(toNumber(before.div(total))),
            shareAfter: ratio(toNumber(after.div(total))),
            trade,
            ...(trade !== "none" && {
              tradeOfPortfolio: ofPortfolio,
              ...(holding && { tradeOfHolding: ofHolding }),
              meaning,
              ...(includeAmounts && {
                tradeValue: money(move.abs()),
                ...(unitPrice?.gt(ZERO) && {
                  tradeQuantity: move.abs().div(unitPrice).toPrecision(6),
                }),
              }),
            }),
          };
        });
        drew(toolCallId, {
          kind: "change",
          after: "At your target",
          before: segmentsOf(summary.allocation, symbolOf(data)),
          later: laterSegments(
            coins.map(({ id, shareAfter }) => ({
              assetId: id,
              share: shareAfter,
            })),
            slotsOf(summary.allocation),
            symbolOf(data),
          ),
        });
        return {
          assumes: REBALANCE_ASSUMES,
          coins,
          ...(wanted && !includeAmounts && { amounts: WITHHELD }),
          ...(includeAmounts && {
            currency: data.baseCurrency,
            total: money(total),
          }),
          ...(!summary.complete && {
            note: "Some coins have no price today: they are left out.",
          }),
        };
      },
    }),

    simulate: tool({
      ...CHAT_TOOLS.simulate,
      execute: async (
        { prices, sales, purchases, includeAmounts: wanted = false },
        { messages, toolCallId },
      ) => {
        const includeAmounts = wanted && amountsAsked();
        const data = await load();
        if (data.records.length === 0) {
          return { note: "The user has no transactions yet." };
        }
        // An amount to buy for is the user's own figure, not the model's.
        const seen = numbersSeen(messages);
        const unseen = (purchases ?? [])
          .map(({ amount }) => amount)
          .filter((amount) => !isSeen(amount, seen));
        if (unseen.length > 0) {
          return {
            error: `Not worked out: ${unseen.join(", ")} is in no user message or tool result of this conversation. Ask the user for the amount.`,
          };
        }
        const text = userText(messages);
        if (
          (sales ?? []).some(
            ({ into }) =>
              into !== undefined && !named(text, data.assetOf(into)),
          )
        ) {
          return { error: NOT_SIMULATED.into_unnamed };
        }
        const summary = await data.summary("1W");
        const held = summary.holdings.flatMap(({ assetId, value }) =>
          value?.gt(ZERO) ? [{ assetId, value }] : [],
        );
        const result = simulate(held, {
          prices: (prices ?? []).map(({ assetId, change }) => ({
            assetId,
            change: decimalOf(change),
          })),
          sales: (sales ?? []).map(({ assetId, part, into }) => ({
            assetId,
            part: decimalOf(part),
            ...(into !== undefined && { into }),
          })),
          purchases: (purchases ?? []).map(({ assetId, amount }) => ({
            assetId,
            amount: decimalOf(amount),
          })),
        });
        if (!result.ok) return { error: NOT_SIMULATED[result.reason] };
        const { before, after, totalBefore, totalMoved, totalAfter } = result;
        const { withdrawn, added } = result;
        const ofTotal = (value: Decimal) =>
          ratio(toNumber(value.div(totalBefore)));
        const fromPrices = ratio(
          toNumber(totalMoved.div(totalBefore).minus(ONE)),
        );
        // What each part of the change is: the development model called money
        // taken out by a sale "the portfolio's return".
        const meaning = [
          prices?.length &&
            `The price moves change the portfolio's value by ${percent(fromPrices)}.`,
          withdrawn.gt(ZERO) &&
            `The sales take ${percent(ofTotal(withdrawn))} of it out: money leaving, not a loss.`,
          added.gt(ZERO) &&
            `The purchases put in ${percent(ofTotal(added))} of new money: not a gain.`,
        ]
          .filter(Boolean)
          .join(" ");
        const shareOf = (value: Decimal | undefined, total: Decimal) =>
          total.gt(ZERO) ? ratio(toNumber((value ?? ZERO).div(total))) : null;
        const notHeld = (prices ?? [])
          .filter(({ assetId }) => !before.has(assetId))
          .map(({ assetId }) => data.assetOf(assetId).symbol);
        drew(toolCallId, {
          kind: "change",
          after: "After the what-if",
          before: segmentsOf(summary.allocation, symbolOf(data)),
          later: laterSegments(
            [...after.entries()].map(([assetId, value]) => ({
              assetId,
              share: shareOf(value, totalAfter),
            })),
            slotsOf(summary.allocation),
            symbolOf(data),
          ),
        });
        return {
          assumes: SIMULATE_ASSUMES,
          valueChange: ratio(toNumber(totalAfter.div(totalBefore).minus(ONE))),
          ...(prices?.length && { fromPrices }),
          ...(withdrawn.gt(ZERO) && { takenOut: ofTotal(withdrawn) }),
          ...(added.gt(ZERO) && { putIn: ofTotal(added) }),
          meaning,
          coins: [...after.entries()].map(([assetId, value]) => {
            const was = before.get(assetId);
            return {
              id: assetId,
              symbol: data.assetOf(assetId).symbol,
              shareNow: shareOf(was, totalBefore),
              shareAfter: shareOf(value, totalAfter),
              valueChange: was?.gt(ZERO)
                ? ratio(toNumber(value.div(was).minus(ONE)))
                : null,
              ...(includeAmounts && { value: money(value) }),
            };
          }),
          ...(notHeld.length > 0 && {
            note: `Not held, so no part of the portfolio: ${notHeld.join(", ")}.`,
          }),
          ...(wanted && !includeAmounts && { amounts: WITHHELD }),
          ...(includeAmounts && {
            currency: data.baseCurrency,
            total: money(totalBefore),
            totalAfter: money(totalAfter),
            withdrawn: money(withdrawn),
          }),
        };
      },
    }),

    convert_currency: tool({
      ...CHAT_TOOLS.convert_currency,
      execute: async ({ amount, from, to }, { messages }) => {
        if (!isSeen(amount, numbersSeen(messages))) {
          return {
            error: `Not converted: ${String(amount)} is in no tool result or user message of this conversation. Get it from a tool first.`,
          };
        }
        const unknown = [from, to].filter((code) => !CURRENCIES.has(code));
        if (unknown.length > 0) {
          return {
            error: `Not converted: Keyworth has no rates for ${unknown.join(", ")}.`,
          };
        }
        const data = await load();
        const rate = await data.exchangeRate(from, to);
        if (!rate) return { error: "Not converted: no rate is available now." };
        const converted = toNumber(decimalOf(amount).times(rate).round(2));
        const shown = Number(rate.toPrecision(6));
        return {
          amount,
          from,
          to,
          rate: shown,
          converted,
          meaning: `${String(amount)} ${from} is ${String(converted)} ${to} at 1 ${from} = ${String(shown)} ${to}.`,
        };
      },
    }),

    calculate: tool({
      ...CHAT_TOOLS.calculate,
      execute: ({ operation, numbers }, { messages }) => {
        // Only figures the conversation holds: an invented one is refused,
        // not computed into something that looks checked.
        const seen = numbersSeen(messages);
        const unseen = numbers.filter((each) => !isSeen(each, seen));
        if (unseen.length > 0) {
          return {
            error: `Not computed: ${unseen.join(", ")} is in no tool result or user message of this conversation. Get it from a tool first.`,
          };
        }
        const result = arithmetic(operation, numbers.map(decimalOf));
        if (!result.ok) {
          return {
            error:
              result.reason === "zero"
                ? "Not computed: it would divide by zero."
                : "Not computed: difference, ratio and percent_change take exactly two numbers.",
          };
        }
        // With a sentence that says what the figure is: the development
        // model read a 141,835% difference as "141,835 times cheaper".
        const [a, b] = numbers;
        switch (operation) {
          case "difference":
            return { of: numbers, difference: computed(result.value) };
          case "ratio": {
            const ratio = computed(result.value);
            return {
              of: numbers,
              ratio,
              meaning: `${String(a)} is ${String(ratio)} times ${String(b)}.`,
            };
          }
          case "percent_change": {
            const percent = toNumber(result.value.times(HUNDRED).round(2));
            // "How many times" too: the model worked it out of the percentage.
            const times = computed(result.value.plus(ONE));
            return {
              from: a,
              to: b,
              percentChange: percent,
              times,
              meaning: `${String(b)} is ${String(Math.abs(percent))}% ${percent < 0 ? "less" : "more"} than ${String(a)}: ${String(times)} times as much.`,
            };
          }
          case "sum":
            return { of: numbers, sum: computed(result.value) };
        }
      },
    }),
  };
}

export type ChatTools = ReturnType<typeof chatTools>;
