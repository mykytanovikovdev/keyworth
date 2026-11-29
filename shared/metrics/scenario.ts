import { type Decimal, decimal, ZERO } from "../money/decimal.ts";

/*
 * A what-if the user asks about, for the chat's `simulate` tool: coins' prices
 * moving by a share, part of a holding sold, a coin bought for an amount. On
 * today's values in the base currency, exact on decimals. Prices move first,
 * then the sales happen at the new prices, then the purchases. It is the
 * user's scenario, not a forecast: nothing here says what prices will do.
 */

const ONE = decimal("1");

export interface ScenarioChange {
  /** A coin's price moving: -0.3 is a 30% fall. */
  prices?: readonly { assetId: string; change: Decimal }[];
  /** Part of a holding sold (0.5 is half); its money buys `into`, or leaves. */
  sales?: readonly { assetId: string; part: Decimal; into?: string }[];
  /** A coin bought for an amount in the base currency: new money. */
  purchases?: readonly { assetId: string; amount: Decimal }[];
}

export type Scenario =
  | {
      ok: true;
      before: Map<string, Decimal>;
      after: Map<string, Decimal>;
      totalBefore: Decimal;
      /** After the prices moved, before any sale or purchase. */
      totalMoved: Decimal;
      totalAfter: Decimal;
      /** What the sales took out of the portfolio. */
      withdrawn: Decimal;
      /** New money the purchases put in. */
      added: Decimal;
    }
  | { ok: false; reason: "empty" | "not_held" | "twice" };

export function simulate(
  values: readonly { assetId: string; value: Decimal }[],
  change: ScenarioChange,
): Scenario {
  const before = new Map(values.map(({ assetId, value }) => [assetId, value]));
  const totalBefore = values.reduce((sum, { value }) => sum.plus(value), ZERO);
  if (totalBefore.lte(ZERO)) return { ok: false, reason: "empty" };
  const prices = change.prices ?? [];
  const sales = change.sales ?? [];
  const once = (ids: readonly string[]) => new Set(ids).size === ids.length;
  if (
    !once(prices.map(({ assetId }) => assetId)) ||
    !once(sales.map(({ assetId }) => assetId))
  ) {
    return { ok: false, reason: "twice" };
  }

  const after = new Map(before);
  const add = (assetId: string, value: Decimal) =>
    after.set(assetId, (after.get(assetId) ?? ZERO).plus(value));
  for (const { assetId, change: by } of prices) {
    const value = after.get(assetId);
    if (value) after.set(assetId, value.times(ONE.plus(by)));
  }
  const sum = (map: Map<string, Decimal>) =>
    [...map.values()].reduce((total, value) => total.plus(value), ZERO);
  const totalMoved = sum(after);
  let withdrawn = ZERO;
  for (const { assetId, part, into } of sales) {
    const value = after.get(assetId);
    if (!value?.gt(ZERO)) return { ok: false, reason: "not_held" };
    const sold = value.times(part);
    after.set(assetId, value.minus(sold));
    if (into === undefined) withdrawn = withdrawn.plus(sold);
    else add(into, sold);
  }
  let added = ZERO;
  for (const { assetId, amount } of change.purchases ?? []) {
    add(assetId, amount);
    added = added.plus(amount);
  }

  return {
    ok: true,
    before,
    after,
    totalBefore,
    totalMoved,
    totalAfter: sum(after),
    withdrawn,
    added,
  };
}
