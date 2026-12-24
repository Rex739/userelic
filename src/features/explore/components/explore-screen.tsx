"use client";

import Link from "next/link";
import { AssetLabel } from "@/components/shared/asset-label";
import { Notice } from "@/components/shared/notice";
import { PageContent } from "@/components/shared/page-content";
import { QueryState } from "@/components/shared/query-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CASH_CODE } from "@/features/portfolio/lib/summarize";
import type { Asset } from "@/services/api/assets";
import { useAssets } from "../hooks/use-assets";

function AssetCard({ asset }: { asset: Asset }) {
  const tradable = asset.routes.buy.state !== "disabled";
  return (
    <Card className="overview-card flex flex-col gap-4 text-sm">
      <AssetLabel code={asset.code} detail={asset.exposure} />
      <p className="text-muted-foreground">Issued by {asset.provider}</p>
      {asset.notes && <p className="text-xs text-muted-foreground">{asset.notes}</p>}
      <div className="mt-auto">
        {tradable
          ? <Button asChild className="w-full"><Link href={`/explore/${asset.contractId}`}>View and buy</Link></Button>
          : <Button className="w-full" variant="outline" disabled>Not available to buy</Button>}
      </div>
    </Card>
  );
}

export function ExploreScreen() {
  return (
    <PageContent title="Explore" heading="Invest in real-world assets" description="Government bonds, loans and savings you can buy with USDC.">
      <QueryState query={useAssets()} loading="Loading assets…">{(assets) => {
        const investments = assets.filter(({ code }) => code !== CASH_CODE);
        if (!investments.length) return <Notice>These assets only exist on Stellar’s main network, so there is nothing to buy on the test network.</Notice>;
        return <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{investments.map((asset) => <AssetCard key={asset.id} asset={asset} />)}</div>;
      }}</QueryState>
    </PageContent>
  );
}
