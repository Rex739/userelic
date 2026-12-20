"use client";

import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { sampleChart } from "../data/sample-data";

export function PortfolioChart() {
  return <Card className="overview-card chart-card"><CardHeader><div><p className="card-eyebrow">YOUR PERFORMANCE</p><CardTitle>Portfolio value</CardTitle></div><span className="gain-badge">+1.63% <span>(+$320.00)</span></span></CardHeader><p className="chart-period">Sample performance · Past 30 days</p><div className="chart-wrap" role="img" aria-label="Sample portfolio value increases from $19,680 to $20,000 over 30 days"><ResponsiveContainer width="100%" height="100%"><AreaChart data={sampleChart} margin={{ top: 10, right: 4, bottom: 0, left: 0 }}><defs><linearGradient id="portfolio-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#6c4de6" stopOpacity={0.22} /><stop offset="100%" stopColor="#6c4de6" stopOpacity={0.01} /></linearGradient></defs><CartesianGrid vertical={false} stroke="#eeecf4" /><XAxis dataKey="day" tickFormatter={(day: number) => [1, 8, 15, 22, 31].includes(day) ? `Jan ${day}` : ""} axisLine={false} tickLine={false} tick={{ fill: "#8b879b", fontSize: 11 }} interval={0} /><YAxis domain={[19500, 20100]} tickFormatter={(value: number) => `$${(value / 1000).toFixed(1)}k`} axisLine={false} tickLine={false} tick={{ fill: "#8b879b", fontSize: 11 }} width={50} /><Tooltip formatter={(value) => [`$${Number(value).toLocaleString()}`, "Sample value"]} labelFormatter={(day) => `Jan ${day}`} /><Area type="monotone" dataKey="value" stroke="#6c4de6" strokeWidth={2.5} fill="url(#portfolio-fill)" /></AreaChart></ResponsiveContainer></div></Card>;
}
