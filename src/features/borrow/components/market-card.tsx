import { AssetLabel } from "@/components/shared/asset-label";
import { DetailList } from "@/components/shared/detail-list";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatUsd } from "@/lib/money";
import type { Offer } from "../lib/offers";

export function MarketCard({ offer: { market, asset, cash, canDeposit }, onChoose }: { offer: Offer; onChoose: () => void }) {
  return (
    <Card className="overview-card grid content-start gap-4 text-sm">
      <AssetLabel code={asset.code} detail={asset.exposure} />
      <DetailList rows={[
        ["Interest per year", market.borrowAprPct === null ? "Unknown" : `${Number(market.borrowAprPct).toFixed(2)}%`],
        ["Available to borrow", market.availableLiquidity === null ? "Unknown" : formatUsd(market.availableLiquidity, cash.decimals)],
      ]} />
      {canDeposit
        ? <Button variant="outline" onClick={onChoose}>Borrow against {asset.code}</Button>
        : <p className="text-muted-foreground">{asset.code} cannot be used as collateral from here yet.</p>}
    </Card>
  );
}
