import { OPERATIONS } from "../metrics/arithmetic.ts";
import { currencyCodeSchema } from "./currencies.ts";
import { cryptoAssetIdSchema, daySchema } from "./market.ts";
import { z } from "./zod.ts";

/*
 * The tools the chat's model may call, as the model sees them: a name, what
 * the tool does and the input it takes. They run in the browser, where the
 * decrypted data is (phase 5: read only); the server passes their definitions
 * to the model and checks the input the model gives them. The same schemas
 * validate a tool call that comes back with the conversation.
 *
 * Minimization (CLAUDE.md, rule 5): by default a tool gives shares, percentages
 * and changes. Amounts (money values, quantities) only when `includeAmounts` is
 * set, which the model is told to do only when the user asks about them.
 */

export const CHAT_PERIODS = ["1W", "1M", "3M", "1Y", "All"] as const;

const period = z
  .enum(CHAT_PERIODS)
  .describe(
    "1W, 1M, 3M or 1Y: the last week, month, 3 months or year up to today. All: since the first transaction.",
  );

const includeAmounts = z
  .boolean()
  .optional()
  .describe(
    "Leave out unless the latest message asks for money values or quantities (how much, in dollars, what it is worth). A question about performance, change, share or risk does not.",
  );

const assetId = cryptoAssetIdSchema.describe(
  'A coin\'s id from search_asset or get_portfolio, such as "crypto:bitcoin".',
);

export const CHAT_TOOLS = {
  search_asset: {
    description:
      "Find a coin by its name or ticker. Returns matching coins with their ids. Use it before any tool that takes a coin the portfolio does not hold.",
    inputSchema: z.object({
      query: z
        .string()
        .min(1)
        .max(50)
        .describe("A name or ticker, such as LTC."),
    }),
  },
  get_portfolio: {
    description:
      "The user's holdings now. Each coin: its share of the portfolio; priceChange, how its market price changed over the period, whenever the user bought it; allTimeReturn, the user's own gain or loss on what they hold of it since they bought it, as a share of what it cost them, whatever the period. The whole portfolio's change over the period, which counts each coin only while it was held.",
    inputSchema: z.object({
      period: period.optional(),
      includeAmounts,
    }),
  },
  list_transactions: {
    description:
      "The user's transactions, newest first, optionally of one coin and between two days: type, coin, day and price.",
    inputSchema: z.object({
      assetId: assetId.optional(),
      from: daySchema.optional().describe("First day, YYYY-MM-DD."),
      to: daySchema.optional().describe("Last day, YYYY-MM-DD."),
      limit: z.int().min(1).max(50).optional(),
      includeAmounts,
    }),
  },
  get_prices: {
    description:
      "Today's prices of coins, in the user's base currency, and when they are from (asOf, UTC).",
    inputSchema: z.object({
      assetIds: z.array(assetId).min(1).max(20),
    }),
  },
  get_price_history: {
    description:
      "A coin's daily market prices over a period, with their change. Not what the user gained or lost on it: that is get_portfolio's allTimeReturn.",
    inputSchema: z.object({ assetId, period }),
  },
  calc_portfolio_metrics: {
    description:
      "The portfolio's change over a period, its largest drop (drawdown), its volatility (annualized), and each held coin's share and the change of its market price over the period. Risk flags, each with its figure, Keyworth's mark and a sentence: one coin above 50% of the portfolio, a coin held 30% or more below its cost, a fall of 30% or more from a peak over the period. The share held in stablecoins.",
    inputSchema: z.object({ period }),
  },
  compare_assets: {
    description:
      "Compare 2 to 5 coins over a period: change, volatility, largest drop and how closely their daily moves follow each other (correlation).",
    inputSchema: z.object({
      assetIds: z.array(assetId).min(2).max(5),
      period,
    }),
  },
  get_coin_result: {
    description:
      "What one coin brought the user, all its trades counted, held or sold off entirely: result, the whole gain or loss as a share of all the money put into it (every purchase with its fee), split into realized (sold), unrealized (still held) and income; the days of the first and last trade, and how many buys and sells. get_portfolio lists only coins held now: use this for a coin sold off, or for what a coin brought in all.",
    inputSchema: z.object({ assetId, includeAmounts }),
  },
  plan_rebalance: {
    description:
      "The trades that bring the portfolio to shares the user asked for, such as 50/50 Bitcoin and Ethereum, or Bitcoin at most 50%. Coins not named share what is left in their current proportions, or it all goes into restInto; when the named shares add up to 1, the coins not named are sold. What is sold pays for what is bought: the total stays the same. Each coin: its share now and after, and the trade, as a share of the portfolio and of the coin's own holding. Only for a target the user set: never propose one.",
    inputSchema: z.object({
      targets: z
        .array(
          z.object({
            assetId,
            share: z
              .number()
              .min(0)
              .max(1)
              .describe("Of the portfolio: 0.5 is 50%."),
            bound: z
              .enum(["exactly", "at_most", "at_least"])
              .optional()
              .describe("exactly unless the user said at most or at least."),
          }),
        )
        .min(1)
        .max(10),
      restInto: assetId
        .optional()
        .describe(
          'Only a coin the user named for it: the coin that takes what the targets leave, the other coins keeping their shares. "Bitcoin at most 50%, what I sell into USDC" is a target for Bitcoin and restInto USDC, not a target for USDC.',
        ),
      includeAmounts,
    }),
  },
  simulate: {
    description:
      "A what-if the user asks about, on today's portfolio: coins' prices moving (change -0.3 is a 30% fall), part of a holding sold (part 0.5 is half), a coin bought for an amount the user gave in the base currency. Returns the portfolio's change in value, split into what the prices did and the money taken out or put in, and each coin's share before and after. Prices move first, then the sales, then the purchases. It is the user's scenario worked out, not a forecast.",
    inputSchema: z.object({
      prices: z
        .array(
          z.object({
            assetId,
            change: z
              .number()
              .min(-1)
              .max(100)
              .describe("-0.3 is a 30% fall, 0.5 a 50% rise."),
          }),
        )
        .max(10)
        .optional(),
      sales: z
        .array(
          z.object({
            assetId,
            part: z
              .number()
              .gt(0)
              .max(1)
              .describe("Of the holding: 0.5 is half, 1 all of it."),
            into: assetId
              .optional()
              .describe(
                "Only a coin the user named: what the sale buys. Without it the money leaves the portfolio.",
              ),
          }),
        )
        .max(10)
        .optional(),
      purchases: z
        .array(
          z.object({
            assetId,
            amount: z
              .number()
              .gt(0)
              .describe("In the base currency, as the user gave it."),
          }),
        )
        .max(10)
        .optional(),
      includeAmounts,
    }),
  },
  convert_currency: {
    description:
      "A figure already in this conversation, from a tool's result or the user's message, in another currency, at the latest daily rate (central banks): a price, a value, a total. Tools give money in the user's base currency; this is the way to any other.",
    inputSchema: z.object({
      amount: z.number().describe("The figure as it was given."),
      from: currencyCodeSchema.describe(
        "Its currency, an ISO code such as USD: the tool result's currency field.",
      ),
      to: currencyCodeSchema.describe("An ISO code, such as EUR or GEL."),
    }),
  },
  calculate: {
    description:
      "Compute with figures already in this conversation, from a tool's result or the user's message: difference (a − b), ratio (a ÷ b, how many times a is b), percent_change (from a to b, in percent: how much more or less b is than a, and how many times a it is), sum (such as two coins' shares together). Call it for every number you would otherwise work out yourself. Give the figures as the tools gave them: a share of 0.6593 as 0.6593.",
    inputSchema: z.object({
      operation: z.enum(OPERATIONS),
      numbers: z
        .array(z.number())
        .min(2)
        .max(10)
        .describe(
          "[a, b] for difference, ratio and percent_change; two or more for sum.",
        ),
    }),
  },
} as const;

export type ChatToolName = keyof typeof CHAT_TOOLS;

export const CHAT_TOOL_NAMES = Object.keys(CHAT_TOOLS) as [
  ChatToolName,
  ...ChatToolName[],
];
