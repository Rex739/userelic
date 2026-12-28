"use client";

import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import { Notice } from "@/components/shared/notice";
import { PageContent } from "@/components/shared/page-content";
import { QueryState } from "@/components/shared/query-state";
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
      <QueryState query={assets} loading="Loading asset…" variant="form">{() => !asset || !cash || asset.id === cash.id || asset.routes.buy.state === "disabled" ? (
        <Notice>This asset cannot be traded here. <Link className="view-link" href="/explore">See all assets</Link></Notice>
      ) : (
        <div className="overview-grid">
          <QueryState query={wallet} loading="Loading your wallet…" variant="form">{(me) => (
            <QueryState query={portfolio} loading="Loading your balances…" variant="form">{(summary) => <TradeForm key={asset.id} asset={asset} cash={cash} me={me} summary={summary} initialSide={initialSide} />}</QueryState>
          )}</QueryState>
          <aside aria-labelledby="investment-risk-title" className="self-start rounded-xl border border-amber-200 bg-amber-50/70 p-5 text-sm text-amber-950">
            <div className="flex items-start gap-3">
              <TriangleAlert size={20} className="mt-0.5 shrink-0 text-amber-700" aria-hidden="true" />
              <div className="min-w-0 space-y-3">
                <div>
                  <h2 id="investment-risk-title" className="font-semibold">Before you invest</h2>
                  <p className="mt-1 text-xs font-medium uppercase tracking-wide text-amber-800">Investment risk disclosure</p>
                  <p className="mt-2">{asset.routes.buy.state === "unverified" ? "The buy route is unverified." : "The buy route is listed."} Eligibility, a current quote, and a successful transaction are not guaranteed.</p>
                </div>
                <ul className="list-disc space-y-2 pl-4 leading-relaxed">
                  <li>The value of {asset.code} can go down as well as up, and it is not a bank deposit.</li>
                  {asset.notes && <li>{asset.notes}</li>}
                  <li>Prices come from exchanges on the Stellar network and change constantly. We never complete a trade below the minimum shown.</li>
                </ul>
              </div>
            </div>
          </aside>
        </div>
      )}</QueryState>
    </PageContent>
  );
}
