import Link from "next/link";
import { CircleDollarSign, Landmark, Layers3 } from "lucide-react";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { sampleHoldings } from "../data/sample-data";

export function HoldingsCard() {
  const icons = { treasury: Landmark, credit: Layers3, cash: CircleDollarSign };
  return <Card className="overview-card holdings-card"><CardHeader><div><p className="card-eyebrow">YOUR ASSETS</p><CardTitle>Holdings</CardTitle></div><Link href="/portfolio" className="view-link">View all</Link></CardHeader><div className="holdings-table"><div className="holdings-head"><span>Asset</span><span>Balance</span><span>Value</span><span>Allocation</span></div>{sampleHoldings.map(({ name, detail, balance, value, allocation, icon }) => { const Icon = icons[icon]; return <div className="holding-row" key={name}><div className="holding-name"><span className={`asset-icon ${icon === "cash" ? "cash-icon" : ""}`}><Icon size={19} /></span><div><strong>{name}</strong><small>{detail}</small></div></div><span className="holding-balance tabular-numbers">{balance}</span><strong className="holding-value tabular-numbers">{value}</strong><span className="holding-allocation tabular-numbers">{allocation}</span></div>; })}</div></Card>;
}
