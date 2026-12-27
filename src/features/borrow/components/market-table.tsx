import { AssetLabel } from "@/components/shared/asset-label";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatUsd } from "@/lib/money";
import type { Offer } from "../lib/offers";

export function MarketTable({ offers, onChoose }: { offers: Offer[]; onChoose: (marketId: string) => void }) {
  return (
    <Card className="overflow-hidden border-border bg-white">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[700px] text-left text-sm">
          <caption className="sr-only">Available borrowing markets</caption>
          <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-5 py-4 font-medium">Collateral</th>
              <th scope="col" className="px-5 py-4 font-medium">Interest per year</th>
              <th scope="col" className="px-5 py-4 font-medium">Available to borrow</th>
              <th scope="col" className="px-5 py-4 text-right font-medium">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {offers.map(({ market, asset, cash, canDeposit }) => (
              <tr key={market.marketId} className="align-middle">
                <th scope="row" className="px-5 py-4 font-normal"><AssetLabel code={asset.code} detail={asset.exposure} /></th>
                <td className="px-5 py-4 tabular-nums">{market.borrowAprPct === null ? "Unknown" : `${Number(market.borrowAprPct).toFixed(2)}%`}</td>
                <td className="px-5 py-4 tabular-nums">{market.availableLiquidity === null ? "Unknown" : formatUsd(market.availableLiquidity, cash.decimals)}</td>
                <td className="px-5 py-4 text-right">{canDeposit
                  ? <Button aria-label={`Borrow against ${asset.code}`} onClick={() => onChoose(market.marketId)}>Borrow</Button>
                  : <span className="text-xs text-muted-foreground">{asset.code} cannot be used as collateral from here yet.</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
