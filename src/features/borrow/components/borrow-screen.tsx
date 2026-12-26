"use client";

import { useState, type ReactNode } from "react";
import { Notice } from "@/components/shared/notice";
import { PageContent } from "@/components/shared/page-content";
import { QueryState } from "@/components/shared/query-state";
import { useAssets } from "@/features/explore/hooks/use-assets";
import { usePortfolio } from "@/features/portfolio/hooks/use-portfolio";
import { CASH_CODE } from "@/features/portfolio/lib/summarize";
import { useWallet } from "@/features/wallet/hooks/use-wallet";
import { errorMessage } from "@/lib/error-message";
import { formatUnits } from "@/lib/money";
import type { Asset } from "@/services/api/assets";
import type { LendingAction } from "@/services/api/lending";
import { useLendingFlow } from "../hooks/use-lending-flow";
import { useMarkets } from "../hooks/use-markets";
import { toOffers, type Offer } from "../lib/offers";
import { FeeNotAgreed } from "../lib/run-flow";
import { BorrowForm } from "./borrow-form";
import { FlowProgress } from "./flow-progress";
import { IdleFundsCard } from "./idle-funds-card";
import { LoanCard } from "./loan-card";
import { MarketCard } from "./market-card";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-8">
      <h2 className="mb-3 font-semibold">{title}</h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{children}</div>
    </section>
  );
}

interface LoansProps { offers: Offer[]; assets: Asset[]; cash: Asset; open: boolean; address: string }

function Loans({ offers, assets, cash, open, address }: LoansProps) {
  const portfolio = usePortfolio();
  const { run, cancel, flow, reset } = useLendingFlow(address);
  const [chosen, setChosen] = useState<string>();

  const assetOf = (assetId: string | undefined) => assets.find(({ id }) => id === assetId);
  const marketOf = (marketId: string) => offers.find(({ market }) => market.marketId === marketId)?.market;
  /** What sending an asset back to Stellar costs. Undefined when the bridge does not say in advance. */
  const feeOf = (assetId: string) => (assetId === cash.id
    ? offers[0]?.market.borrowBridge : offers.find(({ asset }) => asset.id === assetId)?.market.collateralBridge)?.withdrawFee;
  /** `returned` is the asset that ends up in the wallet: its transfer fee, as shown, is what the user agrees to. */
  const start = (action: LendingAction, returned: string, onSuccess?: () => void) => {
    reset();
    run.mutate({ action, agreedFee: BigInt(feeOf(returned) ?? "0") }, { onSuccess });
  };
  const choose = (marketId: string) => { reset(); setChosen(marketId); };

  return (
    <QueryState query={portfolio} loading="Loading your balances…">{(summary) => {
      const { loans, openFlows, idleFunds } = summary;
      const unfinished = flow ?? openFlows[0];
      const busy = run.isPending || cancel.isPending || unfinished?.status === "active";
      const offer = offers.find(({ market }) => market.marketId === chosen);
      const cashHolding = summary.rows.find((row) => row.isCash);
      const cashBalance = cashHolding ? (cashHolding.amount === null ? undefined : BigInt(cashHolding.amount)) : 0n;
      const fee = run.error instanceof FeeNotAgreed ? run.error : undefined;
      const feeAsset = assetOf(fee?.assetId);
      return (
        <>
          {unfinished && (
            <FlowProgress flow={unfinished} running={run.isPending} error={run.error ?? cancel.error}
              newFee={fee && (feeAsset ? `${formatUnits(fee.fee, feeAsset.decimals)} ${feeAsset.code}` : "more than shown")}
              onContinue={() => run.mutate({ action: unfinished, agreedFee: fee?.fee ?? 0n })} onCancel={() => cancel.mutate(unfinished.id)} onClose={reset} />
          )}
          {!unfinished && run.error && <Notice tone="error" className="mb-6">{errorMessage(run.error)}</Notice>}
          {open && (loans === null || idleFunds === null) && <Notice tone="error" className="mb-6">We could not read your lending account right now. This does not mean it is empty.</Notice>}
          {/* While an action runs, its money passes through the lending account and is not left over. */}
          {!busy && !!idleFunds?.length && (
            <Section title="Left in your lending account">
              {idleFunds.map((funds) => {
                const asset = assetOf(funds.assetId);
                const usable = offers.find((item) => item.asset.id === funds.assetId)?.market.marketId;
                return asset && (
                  <IdleFundsCard key={funds.assetId} funds={funds} asset={asset} valueDecimals={summary.decimals} fee={feeOf(funds.assetId)} open={open} busy={busy}
                    onReturn={() => start({ type: "return", assetId: funds.assetId }, funds.assetId)} onUse={usable ? () => choose(usable) : undefined} />
                );
              })}
            </Section>
          )}
          {!!loans?.length && (
            <Section title="Your loans">
              {loans.map((position) => {
                const asset = assetOf(position.collateralAssetId);
                return asset && (
                  <LoanCard key={position.marketId} position={position} asset={asset} cash={cash} cashBalance={cashBalance} valueDecimals={summary.decimals} open={open} busy={busy}
                    liquidationRatio={marketOf(position.marketId)?.liquidationRatio ?? null} withdrawFee={feeOf(asset.id)} onSubmit={(action) => start(action, asset.id)} />
                );
              })}
            </Section>
          )}
          {offer && !unfinished && (
            <BorrowForm key={chosen} offer={offer} summary={summary} position={loans?.find(({ marketId }) => marketId === chosen)}
              idle={idleFunds?.find(({ assetId }) => assetId === offer.asset.id)} open={open && loans !== null && idleFunds !== null} busy={busy}
              onSubmit={(action) => start(action, cash.id, () => setChosen(undefined))} onCancel={() => setChosen(undefined)} />
          )}
          <Section title="What you can borrow against">
            {offers.map((item) => <MarketCard key={item.market.marketId} offer={item} onChoose={() => choose(item.market.marketId)} />)}
          </Section>
        </>
      );
    }}</QueryState>
  );
}

export function BorrowScreen() {
  const markets = useMarkets();
  const assets = useAssets();
  const wallet = useWallet();
  const cash = assets.data?.find(({ code }) => code === CASH_CODE);
  return (
    <PageContent title="Borrow" heading="Borrow without selling" description="Use an investment as security and receive USDC.">
      <QueryState query={markets} loading="Loading loan markets…">{({ markets: list, borrowingOpen }) => (
        <QueryState query={wallet} loading="Loading your wallet…">{({ wallet: { address, status } }) => {
          const offers = cash ? toOffers(list, assets.data ?? [], cash) : [];
          if (!cash || !offers.length) return <Notice>There are no loan markets to show right now.</Notice>;
          return (
            <>
              {!borrowingOpen && <Notice className="mb-6">Borrowing is not open yet. The rates below are live.</Notice>}
              <Loans key={address} offers={offers} assets={assets.data ?? []} cash={cash} open={borrowingOpen && status === "active"} address={address} />
            </>
          );
        }}</QueryState>
      )}</QueryState>
    </PageContent>
  );
}
