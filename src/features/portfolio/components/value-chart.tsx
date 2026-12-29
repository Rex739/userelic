"use client";

import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatSignedUsd } from "@/lib/money";
import { toDrawing, type HistoryPoint } from "../lib/history-series";

const DAY_MS = 86_400_000;
const text = { fill: "var(--muted-foreground)", fontSize: 12 };
const moment = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

/** Round steps around the data. The axis need not start at zero: a line shows change, not size. */
const tick = (value: number) => `${value < 0 ? "−" : ""}$${Math.abs(value).toLocaleString("en-US", { notation: Math.abs(value) >= 10_000 ? "compact" : "standard", maximumFractionDigits: 2 })}`;

/** One line, so it needs no legend: the card's title names it. */
export function ValueChart({ points, decimals }: { points: HistoryPoint[]; decimals: number }) {
  const span = points.at(-1)!.at - points[0]!.at;
  const day = new Intl.DateTimeFormat("en-US", span < 2 * DAY_MS ? { hour: "numeric", minute: "2-digit" } : span > 300 * DAY_MS ? { month: "short", year: "numeric" } : { month: "short", day: "numeric" });
  const last = points.length - 1;
  const data = toDrawing(points, decimals);
  const lastDrawn = data.length - 1;
  return (
    <div className="h-56 w-full" aria-hidden="true">{/* The table below the chart says the same in text. */}
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 20, bottom: 0, left: 0 }} accessibilityLayer={false}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="at" type="number" scale="time" domain={["dataMin", "dataMax"]} tickFormatter={(at: number) => day.format(at)} tick={text} tickLine={false} axisLine={false} minTickGap={48} tickCount={5} />
          <YAxis domain={["auto", "auto"]} tickFormatter={tick} tick={text} tickLine={false} axisLine={false} width={64} />
          <Tooltip cursor={{ stroke: "var(--muted-foreground)", strokeWidth: 1 }} isAnimationActive={false} content={({ active, payload }) => {
            const point = payload?.[0]?.payload as { at: number; value?: bigint } | undefined;
            return active && point?.value !== undefined ? (
              <div className="rounded-lg border bg-white px-3 py-2 text-xs shadow-sm">
                <p className="tabular-numbers text-sm font-semibold">{formatSignedUsd(point.value, decimals)}</p>
                <p className="text-muted-foreground">{point.at === points[last]!.at ? "Latest, " : ""}{moment.format(point.at)}</p>
              </div>
            ) : null;
          }} />
          <Line dataKey="y" type="linear" stroke="var(--primary)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" isAnimationActive={false}
            activeDot={{ r: 5, fill: "var(--primary)", stroke: "white", strokeWidth: 2 }}
            dot={({ cx, cy, index }) => {
              // A dot marks the latest value, and any value alone between two gaps, which no line would show.
              const alone = data[index]?.y != null && data[index - 1]?.y == null && data[index + 1]?.y == null;
              return index === lastDrawn || alone ? <circle key={index} cx={cx} cy={cy} r={4} fill="var(--primary)" stroke="white" strokeWidth={2} /> : <g key={index} />;
            }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
