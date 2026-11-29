import { describe, expect, it } from "vitest";
import {
  type ScenarioChange,
  simulate,
} from "../../../shared/metrics/scenario.ts";
import { decimal } from "../../../shared/money/decimal.ts";

/*
 * A what-if (the chat's simulate) on a portfolio worked out by hand: A 600,
 * B 300, C 100, 1,000 in all.
 */

const VALUES = [
  { assetId: "a", value: decimal("600") },
  { assetId: "b", value: decimal("300") },
  { assetId: "c", value: decimal("100") },
];

const d = decimal;

function outcome(change: ScenarioChange, values = VALUES) {
  const result = simulate(values, change);
  if (!result.ok) return result.reason;
  return {
    after: Object.fromEntries(
      [...result.after].map(([id, value]) => [id, Number(value.toString())]),
    ),
    total: Number(result.totalAfter.toString()),
    withdrawn: Number(result.withdrawn.toString()),
  };
}

describe("simulate", () => {
  it("moves a coin's price", () => {
    expect(outcome({ prices: [{ assetId: "a", change: d("-0.3") }] })).toEqual({
      after: { a: 420, b: 300, c: 100 },
      total: 820,
      withdrawn: 0,
    });
  });

  it("sells part of a holding, its money leaving or buying a coin", () => {
    expect(outcome({ sales: [{ assetId: "c", part: d("0.5") }] })).toEqual({
      after: { a: 600, b: 300, c: 50 },
      total: 950,
      withdrawn: 50,
    });
    expect(
      outcome({ sales: [{ assetId: "b", part: d("0.5"), into: "c" }] }),
    ).toEqual({ after: { a: 600, b: 150, c: 250 }, total: 1000, withdrawn: 0 });
  });

  it("buys a coin for new money", () => {
    expect(
      outcome({ purchases: [{ assetId: "d", amount: d("100") }] }),
    ).toEqual({
      after: { a: 600, b: 300, c: 100, d: 100 },
      total: 1100,
      withdrawn: 0,
    });
  });

  it("moves prices before it sells", () => {
    expect(
      outcome({
        prices: [{ assetId: "a", change: d("-0.5") }],
        sales: [{ assetId: "a", part: d("1") }],
      }),
    ).toEqual({ after: { a: 0, b: 300, c: 100 }, total: 400, withdrawn: 300 });
  });

  it("keeps apart what the prices did and the money in and out", () => {
    const result = simulate(VALUES, {
      prices: [{ assetId: "a", change: d("-0.5") }],
      sales: [{ assetId: "b", part: d("1") }],
      purchases: [{ assetId: "d", amount: d("50") }],
    });
    expect(result.ok && result.totalMoved.toString()).toBe("700");
    expect(result.ok && result.withdrawn.toString()).toBe("300");
    expect(result.ok && result.added.toString()).toBe("50");
    expect(result.ok && result.totalAfter.toString()).toBe("450");
  });

  it("refuses what cannot be worked out", () => {
    expect(outcome({ sales: [{ assetId: "d", part: d("0.5") }] })).toBe(
      "not_held",
    );
    expect(
      outcome({
        prices: [
          { assetId: "a", change: d("0.1") },
          { assetId: "a", change: d("0.2") },
        ],
      }),
    ).toBe("twice");
    expect(outcome({}, [])).toBe("empty");
  });
});
