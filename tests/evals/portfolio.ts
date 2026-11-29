import type { ChatData } from "../../src/features/chat/chat-data.ts";
import { summarize } from "../../src/features/portfolio/summary.ts";
import type { PriceSeries } from "../../shared/metrics/history.ts";
import {
  addDays,
  type MoneyContext,
  type TransactionEntry,
} from "../../shared/metrics/ledger.ts";
import { decimal } from "../../shared/money/decimal.ts";
import {
  type Transaction,
  transactionSchema,
} from "../../shared/schemas/transaction.ts";

/*
 * The made-up portfolio every question is asked about: two years of trades in
 * six coins, one of them sold off entirely, with daily prices drawn through the
 * prices the trades were made at. Everything is relative to `today`, the day
 * the model is told it is. The real tools read it through the same ChatData the
 * page builds (src/features/chat/chat-data.ts).
 */

interface Coin {
  id: string;
  symbol: string;
  name: string;
  /** [days before today, price in US dollars], oldest first, ending at today. */
  path: readonly (readonly [number, number])[];
}

export const COINS: readonly Coin[] = [
  {
    id: "crypto:bitcoin",
    symbol: "BTC",
    name: "Bitcoin",
    path: [
      [760, 47000],
      [700, 52000],
      [420, 64000],
      [200, 98000],
      [120, 70000],
      [30, 94000],
      [7, 91000],
      [0, 88000],
    ],
  },
  {
    id: "crypto:ethereum",
    symbol: "ETH",
    name: "Ethereum",
    path: [
      [760, 2200],
      [650, 2400],
      [400, 3600],
      [200, 2600],
      [60, 3500],
      [20, 3300],
      [0, 3100],
    ],
  },
  {
    id: "crypto:cardano",
    symbol: "ADA",
    name: "Cardano",
    path: [
      [760, 0.3],
      [400, 0.45],
      [250, 0.95],
      [90, 0.5],
      [30, 0.51],
      [0, 0.38],
    ],
  },
  {
    id: "crypto:litecoin",
    symbol: "LTC",
    name: "Litecoin",
    path: [
      [760, 65],
      [380, 70],
      [200, 105],
      [60, 85],
      [0, 62],
    ],
  },
  {
    id: "crypto:solana",
    symbol: "SOL",
    name: "Solana",
    path: [
      [760, 100],
      [300, 140],
      [150, 230],
      [60, 180],
      [0, 155],
    ],
  },
  {
    id: "crypto:usd-coin",
    symbol: "USDC",
    name: "USDC",
    path: [
      [760, 1],
      [0, 1],
    ],
  },
  {
    id: "crypto:ripple",
    symbol: "XRP",
    name: "XRP",
    path: [
      [760, 0.55],
      [200, 2.4],
      [0, 2.1],
    ],
  },
  {
    id: "crypto:dogecoin",
    symbol: "DOGE",
    name: "Dogecoin",
    path: [
      [760, 0.08],
      [200, 0.35],
      [0, 0.17],
    ],
  },
];

/** Units of each currency per US dollar, the same every day. */
const PER_DOLLAR: Record<string, string> = {
  USD: "1",
  EUR: "0.92",
  GEL: "2.7",
};

const make = (fields: Record<string, unknown>): Transaction =>
  transactionSchema.parse({
    source: "manual",
    priceCurrency: "USD",
    ...fields,
  });

const coin = (symbol: string) => {
  const found = COINS.find((each) => each.symbol === symbol);
  if (!found) throw new Error(`No coin ${symbol} in the fixture.`);
  return found.id;
};

/** The trades, newest last: what a person might have done over two years. */
function trades(today: string): TransactionEntry[] {
  const at = (daysAgo: number) => `${addDays(today, -daysAgo)}T12:00:00Z`;
  const trade = (
    type: "buy" | "sell" | "income",
    daysAgo: number,
    symbol: string,
    quantity: string,
    price: string,
    extra: Record<string, unknown> = {},
  ) =>
    make({
      type,
      assetId: coin(symbol),
      executedAt: at(daysAgo),
      quantity,
      price,
      ...extra,
    });
  const list = [
    trade("buy", 700, "BTC", "0.15", "52000", { fee: "5" }),
    trade("buy", 650, "ETH", "2", "2400"),
    trade("buy", 400, "ADA", "6000", "0.45"),
    trade("buy", 380, "LTC", "10", "70"),
    trade("buy", 300, "SOL", "8", "140"),
    trade("buy", 120, "BTC", "0.05", "70000"),
    trade("income", 90, "ADA", "120", "0.5", {
      note: "Staking rewards from my exchange",
    }),
    trade("sell", 60, "SOL", "8", "180"),
    trade("buy", 30, "USDC", "1500", "1"),
    trade("sell", 20, "ETH", "0.5", "3300"),
  ];
  return list.map((value, index) => ({ id: `t${String(index + 1)}`, value }));
}

/** A day's price on a coin's path: straight between its points, gently waved. */
function priceOn(path: Coin["path"], daysAgo: number): number {
  for (let i = 0; i < path.length - 1; i++) {
    const [fromDays, fromPrice] = path[i] ?? [0, 0];
    const [toDays, toPrice] = path[i + 1] ?? [0, 0];
    if (daysAgo <= fromDays && daysAgo >= toDays) {
      const along = (fromDays - daysAgo) / (fromDays - toDays || 1);
      const line = fromPrice + (toPrice - fromPrice) * along;
      // A wave that is zero at each point, so trades keep their prices.
      const wave = Math.sin(along * Math.PI) * Math.sin(daysAgo / 3) * 0.03;
      return line * (1 + wave);
    }
  }
  return path.at(-1)?.[1] ?? 0;
}

const digits = (price: number) => String(Number(price.toPrecision(8)));

/** Every coin's daily closes, from its first point to today. */
function series(today: string, coinOf: Coin): PriceSeries {
  const first = coinOf.path[0]?.[0] ?? 0;
  const points = [];
  for (let daysAgo = first; daysAgo >= 0; daysAgo--) {
    points.push({
      date: addDays(today, -daysAgo),
      price: decimal(digits(priceOn(coinOf.path, daysAgo))),
    });
  }
  return { currency: "USD", points };
}

export interface EvalPortfolio {
  data: ChatData;
  /** What `/api/assets/search` would answer, for the search tool. */
  search: (query: string) => { id: string; symbol: string; name: string }[];
}

export function evalPortfolio(today: string): EvalPortfolio {
  const records = trades(today);
  const histories = new Map(
    COINS.map((each) => [each.id, series(today, each)] as const),
  );
  const money: MoneyContext = {
    baseCurrency: "USD",
    rate: (from, to) => {
      const fromPer = PER_DOLLAR[from];
      const toPer = PER_DOLLAR[to];
      return fromPer && toPer ? decimal(toPer).div(decimal(fromPer)) : null;
    },
  };
  const quote = (assetId: string) => {
    const last = histories.get(assetId)?.points.at(-1);
    return last ? { price: last.price, currency: "USD" } : null;
  };
  const history = (assetId: string) => histories.get(assetId) ?? null;
  const data: ChatData = {
    records,
    baseCurrency: "USD",
    today,
    money,
    quote,
    pricesAsOf: () => `${today}T08:05:00.000Z`,
    assetOf: (assetId) => {
      const found = COINS.find((each) => each.id === assetId);
      return found
        ? { id: found.id, symbol: found.symbol, name: found.name }
        : { id: assetId, symbol: assetId, name: assetId };
    },
    summary: (period) =>
      Promise.resolve(
        summarize(records, { money, quote, history, period, today }),
      ),
    history: (assetId) => Promise.resolve(history(assetId)),
    quotes: () => Promise.resolve(),
    exchangeRate: (from, to) => Promise.resolve(money.rate(from, to, today)),
  };
  const search = (query: string) => {
    const text = query.trim().toLowerCase();
    return COINS.filter(
      (each) =>
        each.symbol.toLowerCase() === text ||
        each.name.toLowerCase().includes(text) ||
        each.id.endsWith(text),
    ).map(({ id, symbol, name }) => ({ id, symbol, name }));
  };
  return { data, search };
}
