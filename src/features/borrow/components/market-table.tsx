import { AssetLabel } from "@/components/shared/asset-label";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatUsd } from "@/lib/money";
import type { Offer } from "../lib/offers";
import type { PortfolioSummary } from "@/features/portfolio/lib/summarize";
import { lenders } from "../lib/lenders";
import { marketLabel } from "../lib/market-label";
import { personalCapacity } from "../lib/personal-capacity";

export function MarketTable({ offers, summary, onChoose }: { offers: Offer[]; summary: PortfolioSummary; onChoose: (marketId: string) => void }) {
  return (
    <Card className="overflow-hidden border-border bg-white">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1000px] text-left text-sm">
          <caption className="sr-only">Available borrowing markets</caption>
          <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-5 py-4 font-medium">Collateral</th>
              <th scope="col" className="px-5 py-4 font-medium">Lender</th>
              <th scope="col" className="px-5 py-4 font-medium">Interest per year</th>
              <th scope="col" className="px-5 py-4 font-medium">Market liquidity</th>
              <th scope="col" className="px-5 py-4 font-medium">Your estimated capacity</th>
              <th scope="col" className="px-5 py-4 text-right font-medium">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {offers.map((offer) => {
              const { market, asset, cash } = offer;
              const capacity = personalCapacity(offer, summary);
              const label = marketLabel(offer, offers);
              return (
              <tr key={market.marketId} className="align-middle">
                <th scope="row" className="px-5 py-4 font-normal"><AssetLabel code={label} detail={asset.exposure} /></th>
                <td className="px-5 py-4">{lenders[market.provider].name}</td>
                <td className="px-5 py-4 tabular-nums">{market.borrowAprPct === null ? "Unknown" : `${Number(market.borrowAprPct).toFixed(2)}%`}</td>
                <td className="px-5 py-4 tabular-nums">{market.availableLiquidity === null ? "Unknown" : formatUsd(market.availableLiquidity, cash.decimals)}</td>
                <td className="px-5 py-4 tabular-nums">{capacity === undefined ? <span aria-label="Estimate unavailable">—</span> : formatUsd(capacity, cash.decimals)}</td>
                <td className="px-5 py-4 text-right"><Button aria-label={`View ${label} with ${lenders[market.provider].name}`} onClick={() => onChoose(market.marketId)}>Borrow</Button></td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
