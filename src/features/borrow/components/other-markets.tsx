import Link from "next/link";
import { AssetLabel } from "@/components/shared/asset-label";
import { Card } from "@/components/ui/card";
import { formatUsd } from "@/lib/money";
import type { Offer } from "../lib/offers";
import { lenders } from "../lib/lenders";
import { marketLabel } from "../lib/market-label";

export function OtherMarkets({ offers, marketId }: { offers: Offer[]; marketId: string }) {
  const others = offers.filter(({ market }) => market.marketId !== marketId);
  return (
    <aside aria-label="Other borrowing markets">
      <Card className="overflow-hidden border-border">
        <div className="border-b border-border px-5 py-4">
          <h2 className="font-semibold">Other assets to borrow against</h2>
          <p className="mt-1 text-sm text-muted-foreground">Choose another market</p>
        </div>
        {others.length ? (
          <ul className="divide-y divide-border">
            {others.map((offer) => { const { market, asset, cash } = offer; return (
              <li key={market.marketId}>
                <Link href={`/borrow/${encodeURIComponent(market.marketId)}`} className="flex items-center justify-between gap-3 px-5 py-4 transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary">
                  <div className="min-w-0"><AssetLabel code={marketLabel(offer, offers)} detail={`${asset.exposure} · ${lenders[market.provider].name}`} /></div>
                  <span className="shrink-0 text-right text-sm tabular-nums">
                    <span className="block font-semibold">{market.borrowAprPct === null ? "Unknown" : `${Number(market.borrowAprPct).toFixed(2)}%`}</span>
                    <span className="block text-xs text-muted-foreground">{market.availableLiquidity === null ? "Availability unknown" : `${formatUsd(market.availableLiquidity, cash.decimals)} market liquidity`}</span>
                  </span>
                </Link>
              </li>
            ); })}
          </ul>
        ) : <p className="px-5 py-4 text-sm text-muted-foreground">No other borrowing markets are available.</p>}
      </Card>
    </aside>
  );
}
