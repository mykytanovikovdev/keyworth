import { isToolUIPart } from "ai";
import type {
  AllocationItem,
  Period,
  SeriesSlot,
} from "../portfolio/summary.ts";
import type { ChatUIMessage } from "./conversation.ts";

/*
 * The data of the chart under an answer (AnswerChart.tsx), as the tools build
 * it from what they computed. It goes to the page beside the tool's result,
 * never to the model (tools.ts, `drew`), and is kept with the answer. One
 * chart an answer: the last tool that drew one.
 */

/** A segment of a shares bar, as `AllocationBar` takes it. */
export interface ChartSegment {
  id: string;
  label: string;
  /** From 0 to 1. */
  share: number;
  slot: SeriesSlot | null;
}

export type AnswerChartData =
  | {
      kind: "price";
      symbol: string;
      currency: string;
      period: Period;
      points: readonly { date: string; price: number }[];
    }
  | { kind: "shares"; segments: readonly ChartSegment[] }
  | {
      kind: "change";
      /** The second bar's caption: "After the what-if", "At your target". */
      after: string;
      before: readonly ChartSegment[];
      later: readonly ChartSegment[];
    };

/** Each coin's color on the portfolio page, by its id; null for the rest. */
export const slotsOf = (allocation: readonly AllocationItem[]) =>
  new Map(
    allocation.flatMap(({ id, slot }) =>
      slot === null ? [] : [[id, slot] as const],
    ),
  );

/** The portfolio's shares as the page draws them: five colors and "Other". */
export function segmentsOf(
  allocation: readonly AllocationItem[],
  symbolOf: (assetId: string) => string,
): ChartSegment[] {
  return allocation.map(({ id, share, slot }) => ({
    id,
    label: id === "other" ? "Other" : symbolOf(id),
    share,
    slot,
  }));
}

/**
 * Shares after a what-if or a target, with each coin's color from today's
 * portfolio: the coins with a color, largest first, and the rest as "Other".
 */
export function laterSegments(
  shares: readonly { assetId: string; share: number | null }[],
  slots: ReadonlyMap<string, SeriesSlot>,
  symbolOf: (assetId: string) => string,
): ChartSegment[] {
  const colored = shares
    .filter(({ assetId, share }) => slots.has(assetId) && (share ?? 0) > 0)
    .sort((a, b) => (b.share ?? 0) - (a.share ?? 0))
    .map(({ assetId, share }) => ({
      id: assetId,
      label: symbolOf(assetId),
      share: share ?? 0,
      slot: slots.get(assetId) ?? null,
    }));
  const other = shares
    .filter(({ assetId }) => !slots.has(assetId))
    .reduce((sum, { share }) => sum + (share ?? 0), 0);
  return other > 0
    ? [...colored, { id: "other", label: "Other", share: other, slot: null }]
    : colored;
}

/** An answer's tool calls, in order. */
export const callIdsOf = (message: ChatUIMessage): string[] =>
  message.parts.flatMap((part) =>
    isToolUIPart(part) ? [part.toolCallId] : [],
  );

/** The chart an answer shows: its last tool call that drew one. */
export function chartOf(
  callIds: readonly string[],
  drawn: ReadonlyMap<string, AnswerChartData>,
): AnswerChartData | undefined {
  for (const id of [...callIds].reverse()) {
    const chart = drawn.get(id);
    if (chart) return chart;
  }
  return undefined;
}
