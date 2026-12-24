"use client";

import Link from "next/link";
import { Notice } from "@/components/shared/notice";
import { PageContent } from "@/components/shared/page-content";
import { QueryState } from "@/components/shared/query-state";
import { Card, CardTitle } from "@/components/ui/card";
import { useAssets } from "@/features/explore/hooks/use-assets";
import { usePortfolio } from "@/features/portfolio/hooks/use-portfolio";
import { CASH_CODE } from "@/features/portfolio/lib/summarize";
import { useWallet } from "@/features/wallet/hooks/use-wallet";
import type { Side } from "@/services/api/swap";
import { TradeForm } from "./trade-form";

export function TradeScreen({ contractId, initialSide }: { contractId: string; initialSide: Side }) {
  const assets = useAssets();
  const wallet = useWallet();
  const portfolio = usePortfolio();
  const asset = assets.data?.find((item) => item.contractId === contractId);
  const cash = assets.data?.find((item) => item.code === CASH_CODE);

  return (
    <PageContent title="Explore" heading={asset?.code ?? "Asset"} description={asset && `${asset.exposure} · issued by ${asset.provider}`}>
      <QueryState query={assets}>{() => !asset || !cash || asset.id === cash.id || asset.routes.buy.state === "disabled" ? (
        <Notice>This asset cannot be traded here. <Link className="view-link" href="/explore">See all assets</Link></Notice>
      ) : (
        <div className="overview-grid">
          <QueryState query={wallet} loading="Loading your wallet…">{(me) => (
            <QueryState query={portfolio} loading="Loading your balances…">{(summary) => <TradeForm key={asset.id} asset={asset} cash={cash} me={me} summary={summary} initialSide={initialSide} />}</QueryState>
          )}</QueryState>
          <Card className="overview-card grid content-start gap-3 text-sm">
            <CardTitle>Before you invest</CardTitle>
            <p>The value of {asset.code} can go down as well as up, and it is not a bank deposit.</p>
            {asset.notes && <p>{asset.notes}</p>}
            <p className="text-muted-foreground">Prices come from exchanges on the Stellar network and change constantly. We never complete a trade below the minimum shown.</p>
          </Card>
        </div>
      )}</QueryState>
    </PageContent>
  );
}
