import { describe, expect, it } from "vitest";
import {
  type AnswerChartData,
  chartOf,
  laterSegments,
  segmentsOf,
  slotsOf,
} from "../../../src/features/chat/charts.ts";

/*
 * The chart under an answer: the portfolio page's colors, the shares after a
 * move with the same colors, and one chart an answer, the last drawn.
 */

const allocation = [
  { id: "crypto:bitcoin", share: 0.6, slot: 1 as const },
  { id: "crypto:ethereum", share: 0.3, slot: 2 as const },
  { id: "other", share: 0.1, slot: null },
];
const symbolOf = (id: string) =>
  ({ "crypto:bitcoin": "BTC", "crypto:ethereum": "ETH" })[id] ?? id;

describe("charts", () => {
  it("draws the shares as the portfolio page does", () => {
    expect(segmentsOf(allocation, symbolOf)).toEqual([
      { id: "crypto:bitcoin", label: "BTC", share: 0.6, slot: 1 },
      { id: "crypto:ethereum", label: "ETH", share: 0.3, slot: 2 },
      { id: "other", label: "Other", share: 0.1, slot: null },
    ]);
  });

  it("keeps each coin's color after a move, the uncolored as Other", () => {
    expect(
      laterSegments(
        [
          { assetId: "crypto:bitcoin", share: 0.4 },
          { assetId: "crypto:ethereum", share: 0.45 },
          { assetId: "crypto:solana", share: 0.1 },
          { assetId: "crypto:cardano", share: 0.05 },
        ],
        slotsOf(allocation),
        symbolOf,
      ),
    ).toEqual([
      { id: "crypto:ethereum", label: "ETH", share: 0.45, slot: 2 },
      { id: "crypto:bitcoin", label: "BTC", share: 0.4, slot: 1 },
      { id: "other", label: "Other", share: 0.15000000000000002, slot: null },
    ]);
  });

  it("shows an answer's last chart", () => {
    const price: AnswerChartData = {
      kind: "price",
      symbol: "SOL",
      currency: "USD",
      period: "1Y",
      points: [],
    };
    const shares: AnswerChartData = { kind: "shares", segments: [] };
    const drawn = new Map<string, AnswerChartData>([
      ["c1", shares],
      ["c3", price],
    ]);
    expect(chartOf(["c1", "c2", "c3"], drawn)).toBe(price);
    expect(chartOf(["c1", "c2"], drawn)).toBe(shares);
    expect(chartOf(["c2"], drawn)).toBeUndefined();
  });
});
