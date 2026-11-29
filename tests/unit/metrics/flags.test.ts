import { describe, expect, it } from "vitest";
import { riskFlags } from "../../../shared/metrics/flags.ts";

/*
 * The chat's risk flags: each one a figure past a mark written in code, at
 * the edges of the marks.
 */

const coin = (
  assetId: string,
  share: number | null,
  allTimeReturn: number | null = 0,
) => ({ assetId, share, allTimeReturn });

describe("riskFlags", () => {
  it("flags one coin above half of the portfolio, not at half", () => {
    expect(riskFlags([coin("a", 0.5), coin("b", 0.5)], -0.1)).toEqual([]);
    expect(riskFlags([coin("a", 0.5001), coin("b", 0.4999)], -0.1)).toEqual([
      { kind: "concentration", assetId: "a", share: 0.5001, mark: 0.5 },
    ]);
  });

  it("flags a coin 30% or more below its cost, and a fall of 30% from a peak", () => {
    expect(
      riskFlags([coin("a", 0.4, -0.3), coin("b", 0.6, -0.2999)], -0.3),
    ).toEqual([
      // In the coins' order, the portfolio's own flag last.
      { kind: "large_loss", assetId: "a", allTimeReturn: -0.3, mark: -0.3 },
      { kind: "concentration", assetId: "b", share: 0.6, mark: 0.5 },
      { kind: "deep_drawdown", drawdown: -0.3, mark: -0.3 },
    ]);
  });

  it("flags nothing it does not know", () => {
    expect(riskFlags([coin("a", null, null)], null)).toEqual([]);
  });
});
