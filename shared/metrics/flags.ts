/*
 * Risk flags for the chat's `calc_portfolio_metrics`: a judgment such as "the
 * portfolio is concentrated" rests on a figure and a mark written here, not on
 * the model's taste (src/features/chat/docs/capabilities.md, rule 2). The marks
 * are Keyworth's yardsticks for pointing a risk out, not advice: the answer
 * gives the figure and the mark, and the user weighs them.
 */

export const RISK_MARKS = {
  /** One coin above half of the portfolio. */
  concentratedShare: 0.5,
  /** A coin held 30% or more below what it cost. */
  largeLoss: -0.3,
  /** The portfolio 30% or more below its peak over the period. */
  deepDrawdown: -0.3,
} as const;

export type RiskFlag =
  | { kind: "concentration"; assetId: string; share: number; mark: number }
  | { kind: "large_loss"; assetId: string; allTimeReturn: number; mark: number }
  | { kind: "deep_drawdown"; drawdown: number; mark: number };

export function riskFlags(
  holdings: readonly {
    assetId: string;
    share: number | null;
    allTimeReturn: number | null;
  }[],
  drawdown: number | null,
): RiskFlag[] {
  const flags: RiskFlag[] = [];
  for (const { assetId, share, allTimeReturn } of holdings) {
    if (share !== null && share > RISK_MARKS.concentratedShare) {
      flags.push({
        kind: "concentration",
        assetId,
        share,
        mark: RISK_MARKS.concentratedShare,
      });
    }
    if (allTimeReturn !== null && allTimeReturn <= RISK_MARKS.largeLoss) {
      flags.push({
        kind: "large_loss",
        assetId,
        allTimeReturn,
        mark: RISK_MARKS.largeLoss,
      });
    }
  }
  if (drawdown !== null && drawdown <= RISK_MARKS.deepDrawdown) {
    flags.push({
      kind: "deep_drawdown",
      drawdown,
      mark: RISK_MARKS.deepDrawdown,
    });
  }
  return flags;
}
