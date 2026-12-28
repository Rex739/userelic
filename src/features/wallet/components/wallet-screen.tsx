"use client";

import { PageContent } from "@/components/shared/page-content";
import { QueryState } from "@/components/shared/query-state";
import { usePortfolio } from "@/features/portfolio/hooks/use-portfolio";
import { useWallet } from "../hooks/use-wallet";
import { DepositCard } from "./deposit-card";
import { WithdrawCard } from "./withdraw-card";

/** `purchased`: the user has just come back from the payment provider. */
export function WalletScreen({ purchased = false }: { purchased?: boolean }) {
  const wallet = useWallet();
  const portfolio = usePortfolio();
  return (
    <PageContent title="Wallet">
      <QueryState query={wallet} loading="Loading your wallet…" variant="cards">{(me) => me.wallet.status === "view_only" ? null : (
        <div className="overview-grid">
          <DepositCard wallet={me.wallet} purchased={purchased} />
          <QueryState query={portfolio} loading="Loading your balances…" variant="form">{({ rows }) => <WithdrawCard address={me.wallet.address} rows={rows} />}</QueryState>
        </div>
      )}</QueryState>
    </PageContent>
  );
}
