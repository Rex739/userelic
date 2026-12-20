import { CircleDollarSign, Layers3, WalletCards } from "lucide-react";
import { Card } from "@/components/ui/card";
import { sampleSummary } from "../data/sample-data";

export function SummaryCards() {
  const icons = { invested: Layers3, cash: WalletCards, borrowed: CircleDollarSign };
  return <div className="overview-summary">{sampleSummary.map(({ label, value, icon }) => { const Icon = icons[icon]; return <Card className="summary-card" key={label}><span className="asset-icon"><Icon size={20} /></span><div><p>{label}</p><strong className="tabular-numbers">{value}</strong></div></Card>; })}</div>;
}
