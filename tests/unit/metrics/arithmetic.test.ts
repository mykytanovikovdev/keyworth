import { describe, expect, it } from "vitest";
import { arithmetic, decimalOf } from "../../../shared/metrics/arithmetic.ts";

/*
 * The arithmetic behind the chat's `calculate` tool: exact on decimals, where
 * floating point would not be (0.1 + 0.2), and refusing what has no answer.
 */

const of = (...numbers: number[]) => numbers.map(decimalOf);
const value = (result: ReturnType<typeof arithmetic>) =>
  result.ok ? result.value.toString() : result.reason;

describe("arithmetic", () => {
  it("adds, subtracts, divides and finds a change exactly", () => {
    expect(value(arithmetic("sum", of(0.1, 0.2)))).toBe("0.3");
    expect(value(arithmetic("sum", of(0.6593, 0.1742, 0.0871)))).toBe("0.9206");
    expect(value(arithmetic("difference", of(62, 88000.37)))).toBe("-87938.37");
    expect(value(arithmetic("ratio", of(1, 4)))).toBe("0.25");
    // From 62 to 88,000: 1418.3548… times more, as a share of 62.
    expect(
      arithmetic("percent_change", of(62, 88000)).ok &&
        value(arithmetic("percent_change", of(62, 88000))).slice(0, 12),
    ).toBe("1418.3548387");
    expect(value(arithmetic("percent_change", of(80, 60)))).toBe("-0.25");
    expect(value(arithmetic("sum", of(1e-7, 1)))).toBe("1.0000001");
  });

  it("refuses a division by zero and the wrong count of numbers", () => {
    expect(value(arithmetic("ratio", of(5, 0)))).toBe("zero");
    expect(value(arithmetic("percent_change", of(0, 5)))).toBe("zero");
    expect(value(arithmetic("difference", of(1, 2, 3)))).toBe("count");
    expect(value(arithmetic("sum", of(1)))).toBe("count");
  });
});
