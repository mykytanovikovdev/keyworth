import { describe, expect, it } from "vitest";
import {
  isTrade,
  rebalance,
  type TargetShare,
} from "../../../shared/metrics/rebalance.ts";
import { decimal } from "../../../shared/money/decimal.ts";

/*
 * The trades to a target the user sets (the chat's plan_rebalance), on a
 * portfolio worked out by hand: A 600, B 300, C 100, 1,000 in all.
 */

const VALUES = [
  { assetId: "a", value: decimal("600") },
  { assetId: "b", value: decimal("300") },
  { assetId: "c", value: decimal("100") },
];

const target = (
  assetId: string,
  share: string,
  bound: TargetShare["bound"] = "exactly",
): TargetShare => ({ assetId, share: decimal(share), bound });

/** Each coin's value after, as plain digits. */
function after(...args: Parameters<typeof rebalance>) {
  const result = rebalance(...args);
  if (!result.ok) return result.reason;
  return Object.fromEntries(
    result.coins.map(({ assetId, after: value }) => [
      assetId,
      Number(value.toFixed(6)),
    ]),
  );
}

describe("rebalance", () => {
  it("spreads what a cap frees over the coins not named, in proportion", () => {
    // A at most 50%: 100 sold; B and C, 3 to 1, take 75 and 25.
    expect(after(VALUES, [target("a", "0.5", "at_most")])).toEqual({
      a: 500,
      b: 375,
      c: 125,
    });
  });

  it("sells the coins not named when the targets make the whole", () => {
    expect(after(VALUES, [target("a", "0.5"), target("b", "0.5")])).toEqual({
      a: 500,
      b: 500,
      c: 0,
    });
  });

  it("puts what is left into the coin named for it, the others kept", () => {
    expect(after(VALUES, [target("a", "0.5", "at_most")], "c")).toEqual({
      a: 500,
      b: 300,
      c: 200,
    });
    // A coin not held yet.
    expect(after(VALUES, [target("a", "0.5")], "d")).toEqual({
      a: 500,
      b: 300,
      c: 100,
      d: 100,
    });
  });

  it("leaves a coin already within its bound as it is", () => {
    expect(after(VALUES, [target("a", "0.9", "at_most")])).toEqual({
      a: 600,
      b: 300,
      c: 100,
    });
    expect(after(VALUES, [target("a", "0.5", "at_least")])).toEqual({
      a: 600,
      b: 300,
      c: 100,
    });
  });

  it("refuses targets that cannot be met", () => {
    expect(after(VALUES, [target("a", "0.7"), target("b", "0.4")])).toBe(
      "over",
    );
    expect(after(VALUES, [target("a", "0.5"), target("a", "0.2")])).toBe(
      "twice",
    );
    expect(
      after([{ assetId: "a", value: decimal("600") }], [target("a", "0.5")]),
    ).toBe("nothing_left");
    expect(after(VALUES, [target("a", "0.5")], "a")).toBe("rest_named");
    // B and C keep 40%, and A at 90% leaves 10%.
    expect(after(VALUES, [target("a", "0.9")], "c")).toBe("rest_short");
    expect(after([], [target("a", "0.5")])).toBe("empty");
  });

  it("does not call rounding a trade", () => {
    expect(isTrade(decimal("0.04"), decimal("1000"))).toBe(false);
    expect(isTrade(decimal("-0.06"), decimal("1000"))).toBe(true);
  });
});
