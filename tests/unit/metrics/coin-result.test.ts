import { describe, expect, it } from "vitest";
import { coinResult } from "../../../shared/metrics/coin-result.ts";
import { buy, entries, income, sell, transferIn, USD } from "./fixtures.ts";

/*
 * What one coin brought, all its trades counted (the chat's
 * get_coin_result), worked out by hand.
 */

const SOL = { assetId: "crypto:solana" };

describe("coinResult", () => {
  it("counts a coin sold off entirely: put in, realized, days and trades", () => {
    // 8 SOL at 140 with a 2 fee, sold at 180 with a 3 fee: 1,122 put in,
    // 1,437 back, 315 made.
    const result = coinResult(
      entries(
        buy("2025-05-01", "8", "140", { ...SOL, fee: "2" }),
        buy("2025-06-01", "1", "50000"),
        sell("2025-09-10", "8", "180", { ...SOL, fee: "3" }),
      ),
      SOL.assetId,
      USD,
    );
    expect(
      result && {
        ...result,
        quantity: result.quantity.toString(),
        putIn: result.putIn?.toString(),
        realizedPnl: result.realizedPnl?.toString(),
        income: result.income?.toString(),
      },
    ).toEqual({
      firstDay: "2025-05-01",
      lastDay: "2025-09-10",
      buys: 1,
      sells: 1,
      quantity: "0",
      putIn: "1122",
      realizedPnl: "315",
      income: "0",
    });
  });

  it("puts in only what was bought, not what was received", () => {
    const result = coinResult(
      entries(
        transferIn("2025-05-01", "10", "1", SOL),
        income("2025-06-01", "1", "2", SOL),
        buy("2025-07-01", "5", "4", SOL),
      ),
      SOL.assetId,
      USD,
    );
    expect(result?.putIn?.toString()).toBe("20");
    expect(result?.income?.toString()).toBe("2");
  });

  it("knows nothing of a coin never traded, and no sum without a rate", () => {
    expect(
      coinResult(entries(buy("2025-05-01", "1", "1")), SOL.assetId, USD),
    ).toBeNull();
    expect(
      coinResult(
        entries(
          buy("2025-05-01", "1", "100", { ...SOL, priceCurrency: "EUR" }),
        ),
        SOL.assetId,
        USD,
      )?.putIn,
    ).toBeNull();
  });
});
