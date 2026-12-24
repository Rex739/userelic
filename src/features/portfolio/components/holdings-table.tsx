import Link from "next/link";
import { AssetLabel } from "@/components/shared/asset-label";
import { formatShare, formatUnits, formatUsd } from "@/lib/money";
import type { PortfolioSummary } from "../lib/summarize";

export function HoldingsTable({ summary, linked = false }: { summary: PortfolioSummary; linked?: boolean }) {
  return (
    <div className="holdings-table">
      <div className="holdings-head"><span>Asset</span><span>Balance</span><span>Value</span><span>Share</span></div>
      {summary.rows.map((row) => {
        const label = <AssetLabel code={row.code} detail={row.asset.exposure} isCash={row.isCash} />;
        return (
          <div className="holding-row" key={row.assetId}>
            {linked && !row.isCash ? <Link href={`/explore/${row.asset.contractId}?side=sell`}>{label}</Link> : label}
            <span className="holding-balance tabular-numbers">{row.amount === null ? "Unavailable" : formatUnits(row.amount, row.decimals)}</span>
            <strong className="holding-value tabular-numbers">{row.value === null ? "No price" : formatUsd(row.value, summary.decimals)}</strong>
            <span className="holding-allocation tabular-numbers">{row.value === null || summary.held === null ? "—" : formatShare(row.value, summary.held)}</span>
          </div>
        );
      })}
    </div>
  );
}
