import { AllocationBar, ValueChart } from "../../ui/index.ts";
import { axisDate, compactMoney, fullDate } from "../portfolio/format.ts";
import type { AnswerChartData } from "./charts.ts";

/*
 * A chart under an answer, drawn from what a tool computed on this device:
 * a coin's prices over a period, the portfolio's shares, or the shares now
 * and after a what-if or a target. Market prices and shares only: no amount
 * is ever drawn, so there is nothing to hide with "Hide amounts". The same
 * charts as the portfolio page, so a coin keeps its color.
 */

const priceFormats = new Map<string, Intl.NumberFormat>();

/** "$88,000", "$0.3812": a coin's price to six significant digits. */
function price(value: number, currency: string): string {
  let format = priceFormats.get(currency);
  if (!format) {
    format = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
      maximumSignificantDigits: 6,
    });
    priceFormats.set(currency, format);
  }
  return format.format(value);
}

const Caption = ({ children }: { children: string }) => (
  <p className="mb-2 text-sm text-fg-muted">{children}</p>
);

export function AnswerChart({ chart }: { chart: AnswerChartData }) {
  switch (chart.kind) {
    case "price": {
      const first = chart.points[0];
      const last = chart.points.at(-1);
      if (!first || !last) return null;
      const change = last.price / first.price - 1;
      return (
        <figure className="mt-4">
          <Caption>{`${chart.symbol} in ${chart.currency}, ${fullDate(first.date)} to ${fullDate(last.date)}`}</Caption>
          <ValueChart
            values={chart.points.map(({ price: value }) => value)}
            labels={chart.points.map(({ date }) =>
              axisDate(date, chart.period),
            )}
            hoverLabels={chart.points.map(({ date }) => fullDate(date))}
            format={(value) => price(value, chart.currency)}
            formatTick={(value) => compactMoney(value, chart.currency)}
            label={`${chart.symbol}'s price ${change >= 0 ? "rose" : "fell"} ${String(Math.abs(Math.round(change * 1000) / 10))}% over the period`}
            height={180}
          />
        </figure>
      );
    }
    case "shares":
      return (
        <figure className="mt-4">
          <Caption>Your portfolio by coin</Caption>
          <AllocationBar
            segments={chart.segments}
            label="Your portfolio by coin"
          />
        </figure>
      );
    case "change":
      return (
        <figure className="mt-4 flex flex-col gap-4">
          <div>
            <Caption>Now</Caption>
            <AllocationBar segments={chart.before} label="Your portfolio now" />
          </div>
          <div>
            <Caption>{chart.after}</Caption>
            <AllocationBar
              segments={chart.later}
              label={`Your portfolio: ${chart.after.toLowerCase()}`}
            />
          </div>
        </figure>
      );
  }
}
