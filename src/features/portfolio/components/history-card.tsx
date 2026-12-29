"use client";

import { useState } from "react";
import { Notice } from "@/components/shared/notice";
import { QueryState } from "@/components/shared/query-state";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { formatSignedUsd } from "@/lib/money";
import type { HistoryRange } from "@/services/api/portfolio";
import { usePortfolioHistory } from "../hooks/use-portfolio-history";
import { toSeries } from "../lib/history-series";
import type { PortfolioSummary } from "../lib/summarize";
import { ValueChart } from "./value-chart";

const ranges: [HistoryRange, string][] = [["week", "Week"], ["month", "Month"], ["year", "Year"], ["all", "All"]];
const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
const moment = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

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
            <ul className="sr-only" aria-label="Portfolio value history">
              {series.points.map(({ at, value }) => <li key={at}>{moment.format(at)}: {formatSignedUsd(value, data.valueDecimals)}</li>)}
            </ul>
          </>
        );
      }}</QueryState>
    </Card>
  );
}
