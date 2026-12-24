import { CircleDollarSign, Layers3, WalletCards } from "lucide-react";
import { Card } from "@/components/ui/card";
import { formatUsd } from "@/lib/money";
import type { PortfolioSummary } from "../lib/summarize";

export function SummaryCards({ summary }: { summary: PortfolioSummary }) {
  const cards = [
    { label: "Invested", value: summary.invested, icon: Layers3 },
    { label: "Available cash", value: summary.cash, icon: WalletCards },
    { label: "Borrowed", value: summary.borrowed, icon: CircleDollarSign },
  ];
  return (
    <div className="overview-summary">
      {cards.map(({ label, value, icon: Icon }) => (
        <Card className="summary-card" key={label}>
          <span className="asset-icon"><Icon size={20} aria-hidden="true" /></span>
          <div><p>{label}</p><strong className="tabular-numbers">{value === null ? "Unknown" : formatUsd(value, summary.decimals)}</strong></div>
        </Card>
      ))}
    </div>
  );
}
