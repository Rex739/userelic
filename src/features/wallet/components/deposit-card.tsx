"use client";

import { Notice } from "@/components/shared/notice";
import { QueryState } from "@/components/shared/query-state";
import { Card, CardTitle } from "@/components/ui/card";
import { formatUnits } from "@/lib/money";
import type { Me, WalletSetup } from "@/services/api/wallet";
import { useWalletSetup } from "../hooks/use-wallet-setup";
import { DepositAddress } from "./deposit-address";
import { SetupPanel } from "./setup-panel";

/** The backend's smallest first deposit (KEEP_XLM), needed here before the wallet exists on the network. */
const FIRST_DEPOSIT_XLM = 5;

function FirstDeposit({ address, missing }: { address: string; missing?: string }) {
  return (
    <>
      {missing ? (
        <Notice>Your wallet is open, but it needs <strong>{formatUnits(missing, 7, { maxFraction: 7 })} XLM</strong> more before you can use it.</Notice>
      ) : (
        <p>Send <strong>at least {FIRST_DEPOSIT_XLM} XLM</strong> to this address to open your wallet. You can buy XLM on most exchanges and withdraw it here.</p>
      )}
      <DepositAddress address={address} />
      <ul className="grid list-disc gap-1 pl-5 text-muted-foreground">
        <li>Choose the <strong>Stellar network</strong> (XLM). Anything sent on another network is lost.</li>
        {!missing && <li>Send XLM first. USDC cannot arrive until your wallet is open.</li>}
        <li>No memo is needed.</li>
        <li>{FIRST_DEPOSIT_XLM} XLM stays in your wallet for network costs. You can turn the rest into USDC.</li>
      </ul>
      <p role="status" className="text-muted-foreground">Waiting for your deposit. This page updates by itself.</p>
    </>
  );
}

function ReadyToDeposit({ address, setup }: { address: string; setup: WalletSetup }) {
  if (!setup.usdcReady) return null;
  return (
    <>
      <p>Send USDC or XLM on the <strong>Stellar network</strong> to this address. Anything sent on another network is lost.</p>
      <DepositAddress address={address} />
    </>
  );
}

export function DepositCard({ wallet }: { wallet: Me["wallet"] }) {
  const { setup, finish } = useWalletSetup(wallet);
  return (
    <Card className="overview-card grid content-start gap-4 text-sm">
      <CardTitle>{wallet.status === "unfunded" ? "Open your wallet" : "Deposit"}</CardTitle>
      {wallet.status === "view_only" && <Notice>Deposits are off in view-only mode.</Notice>}
      {wallet.status === "activating" && <Notice>Opening your wallet on the Stellar network. This usually takes under 30 seconds.</Notice>}
      {wallet.status === "unfunded" && <FirstDeposit address={wallet.address} />}
      {wallet.status === "active" && (
        <QueryState query={setup}>{(data) => data.missing !== "0" ? <FirstDeposit address={wallet.address} missing={data.missing} /> : (
          <>
            <SetupPanel setup={data} pending={finish.isPending} error={finish.error} onFinish={() => finish.mutate(data)} />
            <ReadyToDeposit address={wallet.address} setup={data} />
          </>
        )}</QueryState>
      )}
    </Card>
  );
}
