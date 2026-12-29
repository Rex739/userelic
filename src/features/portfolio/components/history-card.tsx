"use client";

import { useState } from "react";
import { Notice } from "@/components/shared/notice";
import { QueryState } from "@/components/shared/query-state";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { formatSignedUsd } from "@/lib/money";
import type { HistoryRange } from "@/services/api/portfolio";
import { usePortfolioHistory } from "../hooks/use-portfolio-history";
import { toSeries, type HistorySeries } from "../lib/history-series";
import type { PortfolioSummary } from "../lib/summarize";
import { ValueChart } from "./value-chart";

const ranges: [HistoryRange, string][] = [["week", "Week"], ["month", "Month"], ["year", "Year"], ["all", "All"]];
const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
const moment = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

function HistoryTable({ series, decimals }: { series: HistorySeries; decimals: number }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground">Show as a table</summary>
      <div className="mt-2 max-h-64 overflow-y-auto">
        <table className="w-full text-left">
          <thead><tr className="text-muted-foreground"><th className="py-1 font-medium">Date</th><th className="py-1 text-right font-medium">Value</th></tr></thead>
          <tbody>
            {series.points.toReversed().map(({ at, value }) => (
              <tr key={at} className="border-t"><td className="py-1">{moment.format(at)}</td><td className="tabular-numbers py-1 text-right">{formatSignedUsd(value, decimals)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/** How the portfolio's value changed. `updatedAt` is when `summary` was read. */
export function HistoryCard({ summary, updatedAt }: { summary: PortfolioSummary; updatedAt: number }) {
  const [range, setRange] = useState<HistoryRange>("month");
  const history = usePortfolioHistory(range);
  return (
    <Card className="overview-card mb-6 grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><p className="card-eyebrow">OVER TIME</p><CardTitle>Portfolio value</CardTitle></div>
        <div className="flex gap-1" role="group" aria-label="Period">
          {ranges.map(([key, label]) => <Button key={key} variant={key === range ? "default" : "outline"} className="h-9 px-3" aria-pressed={key === range} onClick={() => setRange(key)}>{label}</Button>)}
        </div>
      </div>
      <QueryState query={history} loading="Loading your history…">{(data) => {
        const series = toSeries(data, summary.complete ? summary.total : null, updatedAt);
        if (!series) return <Notice>Your chart starts here. We record your portfolio&apos;s value about every 6 hours, so check back tomorrow.</Notice>;
        return (
          <>
            <p className="text-sm text-muted-foreground">
              <strong className="tabular-numbers font-semibold text-foreground">{formatSignedUsd(series.change, data.valueDecimals, { plus: true })}</strong> since {date.format(series.points[0]!.at)}. This includes money you added or took out.
            </p>
            <ValueChart points={series.points} decimals={data.valueDecimals} />
            <HistoryTable series={series} decimals={data.valueDecimals} />
          </>
        );
      }}</QueryState>
    </Card>
  );
}
