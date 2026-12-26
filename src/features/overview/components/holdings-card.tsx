import { CircleDollarSign, Landmark } from "lucide-react";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import type { Portfolio } from "../types/api";
import { formatUnits, formatUsd } from "../utils/format";

export function HoldingsCard({ portfolio }: { portfolio: Portfolio }) {
  const values = new Map(portfolio.valuation.items.map((item) => [item.assetId, item]));
  return <Card className="overview-card holdings-card"><CardHeader><div><p className="card-eyebrow">SHARED ACCOUNT</p><CardTitle>Holdings</CardTitle></div></CardHeader><div className="holdings-table"><div className="holdings-head live-holdings"><span>Asset</span><span>Balance</span><span>Value</span></div>{portfolio.holdings.length === 0 && <p className="overview-empty">No holdings found.</p>}{portfolio.holdings.map((holding) => { const item = values.get(holding.assetId); const cash = holding.code === "USDC"; const Icon = cash ? CircleDollarSign : Landmark; const value = item?.valuationStatus === "ok" ? formatUsd(item.value, portfolio.valuation.valueDecimals) : "Unavailable"; return <div className="holding-row live-holdings" key={holding.assetId}><div className="holding-name"><span className={`asset-icon ${cash ? "cash-icon" : ""}`}><Icon size={19} aria-hidden="true" /></span><div><strong>{holding.code}</strong><small>{holding.known ? "Stellar asset" : "Unrecognized asset"}</small></div></div><span className="holding-balance tabular-numbers">{formatUnits(holding.amount, holding.decimals)}</span><strong className="holding-value tabular-numbers">{value}</strong></div>; })}</div></Card>;
}
