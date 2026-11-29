import { type Decimal, decimal, ZERO } from "../money/decimal.ts";

/*
 * The trades that bring a portfolio to shares the user set ("50/50 Bitcoin
 * and Ethereum", "Bitcoin at most 50%"), for the chat's `plan_rebalance`
 * tool. Arithmetic on today's values in the base currency, exact on decimals:
 * what is sold pays for what is bought, so the total stays the same. Fees,
 * taxes and the price moving while trading are left out, and the tool says so.
 */

const ONE = decimal("1");

/** A share counts as reached within half a basis point: rounding, not a trade. */
const NEGLIGIBLE = decimal("0.00005");

export interface TargetShare {
  assetId: string;
  /** Of the portfolio, from 0 to 1. */
  share: Decimal;
  /** "at_most" and "at_least" leave a coin already within the bound as it is. */
  bound: "exactly" | "at_most" | "at_least";
}

export interface Rebalanced {
  assetId: string;
  /** In the base currency, today and after the trades. */
  before: Decimal;
  after: Decimal;
}

export type Rebalance =
  | { ok: true; total: Decimal; coins: Rebalanced[] }
  | {
      ok: false;
      reason:
        | "empty"
        | "twice"
        | "over"
        | "nothing_left"
        | "rest_named"
        | "rest_short";
    };

/**
 * Values after reaching the targets. Coins not named share what the targets
 * leave in their current proportions, or, with `restInto`, keep their shares
 * while that coin takes the rest. Targets that add up to the whole sell the
 * coins not named.
 */
export function rebalance(
  values: readonly { assetId: string; value: Decimal }[],
  targets: readonly TargetShare[],
  restInto?: string,
): Rebalance {
  const total = values.reduce((sum, { value }) => sum.plus(value), ZERO);
  if (total.lte(ZERO)) return { ok: false, reason: "empty" };
  const named = new Set(targets.map(({ assetId }) => assetId));
  if (named.size !== targets.length) return { ok: false, reason: "twice" };
  if (restInto !== undefined && named.has(restInto)) {
    return { ok: false, reason: "rest_named" };
  }

  const valueOf = (assetId: string) =>
    values.find((each) => each.assetId === assetId)?.value ?? ZERO;
  const shareOf = (assetId: string) => valueOf(assetId).div(total);
  const after = new Map<string, Decimal>();
  for (const { assetId, share, bound } of targets) {
    const now = shareOf(assetId);
    after.set(
      assetId,
      bound === "at_most" && now.lt(share)
        ? now
        : bound === "at_least" && now.gt(share)
          ? now
          : share,
    );
  }
  const set = [...after.values()].reduce((sum, each) => sum.plus(each), ZERO);
  if (set.minus(ONE).gt(NEGLIGIBLE)) return { ok: false, reason: "over" };
  const left = ONE.minus(set);

  const others = [
    ...new Set([
      ...values.map(({ assetId }) => assetId),
      ...(restInto ? [restInto] : []),
    ]),
  ].filter((assetId) => !named.has(assetId));
  if (restInto !== undefined) {
    const kept = others
      .filter((assetId) => assetId !== restInto)
      .reduce((sum, assetId) => {
        after.set(assetId, shareOf(assetId));
        return sum.plus(shareOf(assetId));
      }, ZERO);
    const rest = left.minus(kept);
    if (rest.lt(NEGLIGIBLE.neg())) return { ok: false, reason: "rest_short" };
    after.set(restInto, rest.lt(ZERO) ? ZERO : rest);
  } else if (left.gt(NEGLIGIBLE)) {
    const unnamed = others.reduce((sum, id) => sum.plus(shareOf(id)), ZERO);
    if (unnamed.eq(ZERO)) return { ok: false, reason: "nothing_left" };
    for (const assetId of others) {
      after.set(assetId, shareOf(assetId).times(left).div(unnamed));
    }
  } else {
    for (const assetId of others) after.set(assetId, ZERO);
  }

  return {
    ok: true,
    total,
    coins: [...after.entries()].map(([assetId, share]) => ({
      assetId,
      before: valueOf(assetId),
      after: share.times(total),
    })),
  };
}

/** Whether a move of this value is a trade, not rounding. */
export const isTrade = (move: Decimal, total: Decimal) =>
  move.abs().gt(total.times(NEGLIGIBLE));
