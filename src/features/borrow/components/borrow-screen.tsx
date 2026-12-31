"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Notice } from "@/components/shared/notice";
import { PageContent } from "@/components/shared/page-content";
import { QueryState } from "@/components/shared/query-state";
import { useToast } from "@/components/ui/toast";
import { useAssets } from "@/features/explore/hooks/use-assets";
import { usePortfolio } from "@/features/portfolio/hooks/use-portfolio";
import { CASH_CODE } from "@/features/portfolio/lib/summarize";
import { useWallet } from "@/features/wallet/hooks/use-wallet";
import { useRefreshAccount } from "@/features/wallet/hooks/use-refresh-account";
import { errorMessage } from "@/lib/error-message";
import { formatUnits } from "@/lib/money";
import type { Asset } from "@/services/api/assets";
import type { LendingAction, LendingMarket } from "@/services/api/lending";
import { useLendingFlow } from "../hooks/use-lending-flow";
import { useMarkets } from "../hooks/use-markets";
import { collateralWith } from "../lib/loan-math";
import { useCompletedBorrow } from "../lib/completed-borrow";
import { marketLabel } from "../lib/market-label";
import { marketStatus } from "../lib/market-status";
import { toOffers, type Offer } from "../lib/offers";
import { FeeNotAgreed } from "../lib/run-flow";
import { BorrowForm } from "./borrow-form";
import { FlowProgress, flowTitles } from "./flow-progress";
import { IdleFundsCard } from "./idle-funds-card";
import { LoanCard } from "./loan-card";
import { MarketTable } from "./market-table";
import { OtherMarkets } from "./other-markets";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-8">
      <h2 className="mb-3 font-semibold">{title}</h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{children}</div>
    </section>
  );
}

interface LoansProps { markets: LendingMarket[]; offers: Offer[]; assets: Asset[]; cash: Asset; active: boolean; address: string; marketId?: string; myLoans: boolean; selectedMarket?: string }

function Loans({ markets, offers, assets, cash, active, address, marketId, myLoans, selectedMarket }: LoansProps) {
  const router = useRouter();
  const portfolio = usePortfolio();
  const { run, cancel, flow, reset } = useLendingFlow(address);
  const refresh = useRefreshAccount();
  const toast = useToast();
  const [dialogOpen, setDialogOpen] = useState(false);
  const showCompleted = useCompletedBorrow((state) => state.show);

  const complete = (completed: NonNullable<typeof flow>, loanMarket?: string) => {
    if (completed.type !== "borrow") { setDialogOpen(true); return; }
    // The market page unmounts on navigation. Keep the confirmation available in My loans.
    showCompleted(completed);
    router.push(loanMarket ? `/borrow/my-loans?${new URLSearchParams({ market: loanMarket })}` : "/borrow/my-loans");
  };

  const assetOf = (assetId: string | undefined) => assets.find(({ id }) => id === assetId);
  const marketOf = (id: string) => markets.find((market) => market.marketId === id);
  const templar = markets.filter(({ provider }) => provider === "templar");
  const templarOpen = active && templar.some(({ borrowingOpen }) => borrowingOpen);
  /** XOXNO loans can always be repaid and collateral taken back, also while it takes no new ones. */
  const canManage = (provider: LendingMarket["provider"]) => (provider === "xoxno" ? active : templarOpen);
  /** What sending an asset back to Stellar costs. Undefined when the bridge does not say in advance. */
  const bridgeFee = (assetId: string) => (assetId === cash.id
    ? templar.find(({ borrowBridge }) => borrowBridge)?.borrowBridge : templar.find(({ collateralAssetId }) => collateralAssetId === assetId)?.collateralBridge)?.withdrawFee;
  /** `returned` is the asset that ends up in the wallet: its transfer fee, as shown, is what the user agrees to. */
  const start = (action: LendingAction, returned: string, provider: LendingMarket["provider"]) => {
    reset();
    setDialogOpen(true);
    run.mutate({ action, agreedFee: provider === "xoxno" ? 0n : BigInt(bridgeFee(returned) ?? "0") }, {
      onSuccess: (completed) => complete(completed, "marketId" in action ? action.marketId : undefined),
      onError: (error) => {
        if (error instanceof FeeNotAgreed) { setDialogOpen(true); return; }
        setDialogOpen(false);
        toast({ title: "Transaction needs attention", description: errorMessage(error), action: { label: "View details", onClick: () => setDialogOpen(true) } });
      },
    });
  };
  const continueFlow = (action: NonNullable<typeof flow>, agreedFee: bigint) => {
    setDialogOpen(true);
    run.mutate({ action, agreedFee }, {
      onSuccess: (completed) => complete(completed, marketId ?? selectedMarket),
      onError: (error) => {
        if (error instanceof FeeNotAgreed) { setDialogOpen(true); return; }
        setDialogOpen(false);
        toast({ title: "Transaction needs attention", description: errorMessage(error), action: { label: "View details", onClick: () => setDialogOpen(true) } });
      },
    });
  };
  const choose = (id: string) => { reset(); router.push(`/borrow/${encodeURIComponent(id)}`); };

  return (
    <QueryState query={portfolio} loading="Loading your balances…" variant={marketId ? "form" : "table"}>{(summary) => {
      const { loans, openFlows, idleFunds } = summary;
      // Prefer live progress over the last portfolio snapshot. A reload restores the open flow from the server.
      const unfinished = flow ?? openFlows[0];
      const busy = run.isPending || cancel.isPending || unfinished?.status === "active";
      const offer = offers.find(({ market }) => market.marketId === marketId);
      const unavailable = !offer ? undefined
        : marketStatus(offer) ? "Borrowing is currently unavailable"
        : !active ? "Open your wallet to borrow"
        : loans === null ? "Your loans could not be read"
        : offer.market.provider === "templar" && idleFunds === null ? "Lending account unavailable" : undefined;
      const cashHolding = summary.rows.find((row) => row.isCash);
      const cashBalance = cashHolding ? (cashHolding.amount === null ? undefined : BigInt(cashHolding.amount)) : 0n;
      const fee = run.error instanceof FeeNotAgreed ? run.error : undefined;
      const feeAsset = assetOf(fee?.assetId);
      return (
        <>
          {(unfinished || run.isPending || run.error) && (
            <FlowProgress flow={unfinished} running={run.isPending || cancel.isPending} error={run.error ?? cancel.error} open={dialogOpen}
              newFee={fee && (feeAsset ? `${formatUnits(fee.fee, feeAsset.decimals)} ${feeAsset.code}` : "more than shown")}
              onContinue={() => { if (unfinished) continueFlow(unfinished, fee?.fee ?? 0n); }} onCancel={() => { if (unfinished) cancel.mutate(unfinished.id, { onSuccess: () => setDialogOpen(false), onError: (error) => { setDialogOpen(false); toast({ title: "Could not cancel action", description: errorMessage(error) }); } }); }} onClose={() => { setDialogOpen(false); if (!run.isPending && (!unfinished || unfinished.status !== "active")) reset(); }} />
          )}
          {!dialogOpen && (unfinished || run.isPending || run.error) && <Notice className="mb-6">
            {unfinished ? `${flowTitles[unfinished.type]} — ${unfinished.status === "active" ? (run.isPending ? "in progress" : "ready to continue") : unfinished.status === "succeeded" ? "completed" : "needs attention"}.` : run.isPending ? "Preparing your transaction…" : "Your transaction needs attention."}{" "}
            <button type="button" className="view-link cursor-pointer" onClick={() => setDialogOpen(true)}>View details</button>
          </Notice>}
          {active && loans === null && <Notice tone="error" className="mb-6">We could not read your loans right now. This does not mean you have none. <button type="button" className="view-link cursor-pointer" onClick={() => void refresh()}>Try again</button></Notice>}
          {templarOpen && loans !== null && idleFunds === null && <Notice tone="error" className="mb-6">We could not read your lending account right now. This does not mean it is empty.</Notice>}
          {/* While an action runs, its money passes through the lending account and is not left over. */}
          {myLoans && !busy && !!idleFunds?.length && (
            <Section title="Left in your lending account">
              {idleFunds.map((funds) => {
                const asset = assetOf(funds.assetId);
                const usable = offers.find((item) => item.market.provider === "templar" && item.asset.id === funds.assetId)?.market.marketId;
                return asset && (
                  <IdleFundsCard key={funds.assetId} funds={funds} asset={asset} valueDecimals={summary.decimals} fee={bridgeFee(funds.assetId)} open={templarOpen} busy={busy}
                    onReturn={() => start({ type: "return", assetId: funds.assetId }, funds.assetId, "templar")} onUse={usable ? () => choose(usable) : undefined} />
                );
              })}
            </Section>
          )}
          {myLoans && !!loans?.length && (
            <Section title="My loans">
              {[...loans].sort((a, b) => Number(b.marketId === selectedMarket) - Number(a.marketId === selectedMarket)).map((position) => {
                const asset = assetOf(position.collateralAssetId);
                return asset && (
                  <div key={position.marketId} className={position.marketId === selectedMarket ? "rounded-xl ring-2 ring-primary/50" : undefined}>
                    <LoanCard position={position} asset={asset} cash={cash} cashBalance={cashBalance} valueDecimals={summary.decimals} open={canManage(position.provider)} busy={busy}
                      liquidationRatio={marketOf(position.marketId)?.liquidationRatio ?? null} withdrawFee={bridgeFee(asset.id)} onSubmit={(action) => start(action, asset.id, position.provider)} />
                  </div>
                );
              })}
            </Section>
          )}
          {myLoans && loans !== null && loans.length === 0 && !unfinished && <Notice>You have no loans yet. <Link className="view-link" href="/borrow">Explore borrowing markets</Link></Notice>}
          {offer && !unfinished && (
            <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(300px,360px)]">
              <BorrowForm key={marketId} offer={offer} marketName={marketLabel(offer, offers)} summary={summary} position={loans?.find((position) => position.marketId === marketId)}
                lenderValue={collateralWith(loans ?? [], offer.market.provider)}
                idle={offer.market.provider === "templar" ? idleFunds?.find(({ assetId }) => assetId === offer.asset.id) : undefined}
                open={!unavailable} unavailableReason={unavailable} busy={busy}
                onSubmit={(action) => start(action, cash.id, offer.market.provider)} onCancel={() => router.push("/borrow")} />
              <OtherMarkets offers={offers} marketId={offer.market.marketId} />
            </div>
          )}
          {marketId && !offer && <Notice>That borrowing market is unavailable. <Link className="view-link" href="/borrow">View borrowing markets</Link></Notice>}
          {!marketId && !myLoans && <section className="mb-8">
            <h2 className="mb-3 font-semibold">What you can borrow against</h2>
            <p className="mb-3 text-sm text-muted-foreground">Your estimated capacity uses your current collateral and debt, subject to market liquidity and eligibility. An estimate appears when the required data is available; actual borrowing may be lower.</p>
            <MarketTable offers={offers} summary={summary} onChoose={choose} />
          </section>}
        </>
      );
    }}</QueryState>
  );
}

export function BorrowScreen({ marketId, myLoans = false, selectedMarket }: { marketId?: string; myLoans?: boolean; selectedMarket?: string }) {
  const markets = useMarkets();
  const assets = useAssets();
  const wallet = useWallet();
  const cash = assets.data?.find(({ code }) => code === CASH_CODE);
  const completed = useCompletedBorrow((state) => state.flow);
  const clearCompleted = useCompletedBorrow((state) => state.clear);
  return (
    <PageContent title={myLoans ? "My loans" : "Borrow"}>
      {myLoans && completed && <FlowProgress flow={completed} running={false} error={undefined} open onContinue={clearCompleted} onCancel={clearCompleted} onClose={clearCompleted} />}
      <QueryState query={markets} loading="Loading loan markets…" variant={marketId ? "form" : "table"}>{({ markets: list }) => (
        <QueryState query={wallet} loading="Loading your wallet…" variant={marketId ? "form" : "table"}>{({ wallet: { address, status } }) => {
          const offers = cash ? toOffers(list, assets.data ?? [], cash) : [];
          if (!cash || (!myLoans && !offers.length)) return <Notice>There are no loan markets to show right now.</Notice>;
          return (
            <>
              {!myLoans && !offers.some(({ market }) => market.borrowingOpen) && <Notice className="mb-6">Borrowing is not open yet.{!marketId && " Market rates are shown for reference."}</Notice>}
              <Loans key={address} markets={list} offers={offers} assets={assets.data ?? []} cash={cash} active={status === "active"} address={address} marketId={marketId} myLoans={myLoans} selectedMarket={selectedMarket} />
            </>
          );
        }}</QueryState>
      )}</QueryState>
    </PageContent>
  );
}
