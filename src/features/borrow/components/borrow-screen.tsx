"use client";

import { AssetLabel } from "@/components/shared/asset-label";
import { Notice } from "@/components/shared/notice";
import { PageContent } from "@/components/shared/page-content";
import { QueryState } from "@/components/shared/query-state";
import { Card } from "@/components/ui/card";
import { useAssets } from "@/features/explore/hooks/use-assets";
import { formatUsd } from "@/lib/money";
import type { Asset } from "@/services/api/assets";
import { ApiError } from "@/services/api/client";
import type { LendingMarket } from "@/services/api/lending";
import { useMarkets } from "../hooks/use-markets";

const USDC_DECIMALS = 7;
const notOffered = ["network_unsupported", "provider_not_configured"];

function MarketCard({ market, asset }: { market: LendingMarket; asset: Asset }) {
  return (
    <Card className="overview-card grid gap-3 text-sm">
      <AssetLabel code={asset.code} detail={asset.exposure} />
      <dl className="grid gap-1">
        <div className="flex justify-between"><dt className="text-muted-foreground">Interest per year</dt><dd>{market.borrowAprPct ? `${Number(market.borrowAprPct).toFixed(1)}%` : "Unknown"}</dd></div>
        <div className="flex justify-between"><dt className="text-muted-foreground">Available to borrow</dt><dd className="tabular-numbers">{market.availableLiquidity ? formatUsd(market.availableLiquidity, USDC_DECIMALS) : "Unknown"}</dd></div>
      </dl>
    </Card>
  );
}

export function BorrowScreen() {
  const markets = useMarkets();
  const assets = useAssets().data ?? [];
  const unavailable = markets.error instanceof ApiError && notOffered.includes(markets.error.code);
  return (
    <PageContent title="Borrow" heading="Borrow without selling" description="Use an investment as security and receive USDC.">
      <Notice className="mb-4">Borrowing is not open yet. You can already see the markets we plan to offer.</Notice>
      {!unavailable && (
        <QueryState query={markets} loading="Loading loan markets…">{(list) => {
          const offered = list.flatMap((market) => {
            const asset = assets.find(({ id }) => id === market.collateralAssetId);
            return asset && market.state !== "disabled" ? [{ market, asset }] : [];
          });
          return offered.length
            ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{offered.map(({ market, asset }) => <MarketCard key={market.marketId} market={market} asset={asset} />)}</div>
            : <p className="text-sm text-muted-foreground">There are no loan markets to show right now.</p>;
        }}</QueryState>
      )}
    </PageContent>
  );
}
