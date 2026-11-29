import { type Decimal, ZERO } from "../money/decimal.ts";
import {
  applyQuantity,
  inOrder,
  type MoneyContext,
  tradeAmounts,
  type TransactionEntry,
  utcDate,
} from "./ledger.ts";
import { computePositions } from "./positions.ts";

/*
 * What one coin brought, all its trades counted, for the chat's
 * `get_coin_result`: a coin sold off entirely has no holding, so the portfolio
 * does not show it, yet it made or lost money. Realized and income come from
 * the positions (average cost, docs/calculations.md); what is still held is
 * the caller's, from today's value. "Put in" is every purchase with its fee.
 */

export interface CoinResult {
  firstDay: string;
  lastDay: string;
  buys: number;
  sells: number;
  /** Units held today. */
  quantity: Decimal;
  /** Every purchase with its fee, in the base currency; null when a rate is missing. */
  putIn: Decimal | null;
  realizedPnl: Decimal | null;
  income: Decimal | null;
}

/** null when the user never had the coin. */
export function coinResult(
  entries: readonly TransactionEntry[],
  assetId: string,
  money: MoneyContext,
): CoinResult | null {
  const own = inOrder(entries).filter(({ value }) => value.assetId === assetId);
  const [first] = own;
  const last = own.at(-1);
  if (!first || !last) return null;

  let putIn: Decimal | null = ZERO;
  let held = ZERO;
  for (const { value } of own) {
    const { counted, quantity } = applyQuantity(held, value);
    held = quantity;
    if (value.type !== "buy" || putIn === null) continue;
    const { gross, fee } = tradeAmounts(value, counted, money);
    putIn = gross && fee ? putIn.plus(gross).plus(fee) : null;
  }
  const position = computePositions(own, money).positions.find(
    (each) => each.assetId === assetId,
  );
  return {
    firstDay: utcDate(first.value.executedAt),
    lastDay: utcDate(last.value.executedAt),
    buys: own.filter(({ value }) => value.type === "buy").length,
    sells: own.filter(({ value }) => value.type === "sell").length,
    quantity: position?.quantity ?? ZERO,
    putIn,
    realizedPnl: position?.amounts?.realizedPnl ?? null,
    income: position?.amounts?.income ?? null,
  };
}
