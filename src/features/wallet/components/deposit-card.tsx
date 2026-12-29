"use client";

import { Notice } from "@/components/shared/notice";
import { QueryState } from "@/components/shared/query-state";
import { Card, CardTitle } from "@/components/ui/card";
import { formatUnits } from "@/lib/money";
import type { Me, WalletSetup } from "@/services/api/wallet";
import { useWalletSetup } from "../hooks/use-wallet-setup";
import { FIRST_DEPOSIT_XLM } from "../lib/first-deposit";
import { BuyPanel } from "./buy-panel";
import { DepositAddress } from "./deposit-address";
import { SetupPanel } from "./setup-panel";

function FirstDeposit({ address, missing }: { address: string; missing?: string }) {
  return (
    <>
      <BuyPanel code="XLM" />
      {missing ? (
        <Notice>Your wallet is open, but it needs <strong>{formatUnits(missing, 7, { maxFraction: 7 })} XLM</strong> more before you can use it.</Notice>
      ) : (
        <p>To use userelic, send <strong>at least {FIRST_DEPOSIT_XLM} XLM</strong> to this address to open your wallet. You can buy XLM on most exchanges and withdraw it here.</p>
      )}
      <DepositAddress address={address} />
      <ul className="grid list-disc gap-1 pl-5 text-muted-foreground">
        <li>Choose the <strong>Stellar network</strong> (XLM). Anything sent on another network is lost.</li>
        {!missing && <li>Send XLM first. USDC cannot arrive until your wallet is open.</li>}
        <li>No memo is needed.</li>
        <li>The {FIRST_DEPOSIT_XLM} XLM minimum is userelic’s setup requirement, not a universal Stellar minimum. Once your wallet is open, the setup screen shows the XLM kept as a reserve and fee buffer.</li>
        <li>Unused XLM remains in your wallet. Network reserves may restrict what can be spent, and userelic does not currently offer XLM withdrawals. XLM above the app buffer may be converted to USDC.</li>
      </ul>
      <p role="status" className="text-muted-foreground">Waiting for your deposit. This page updates by itself.</p>
    </>
  );
}

function ReadyToDeposit({ address, setup }: { address: string; setup: WalletSetup }) {
  if (!setup.usdcReady) return null;
  return (
    <>
      <BuyPanel code="USDC" />
      <p>Send USDC or XLM on the <strong>Stellar network</strong> to this address. Anything sent on another network is lost.</p>
      <DepositAddress address={address} />
    </>
  );
}

export function DepositCard({ wallet, purchased }: { wallet: Me["wallet"]; purchased: boolean }) {
  const { setup, finish, enableUsdc } = useWalletSetup(wallet);
  return (
    <Card className="overview-card grid content-start gap-4 text-sm">
      <CardTitle>{wallet.status === "unfunded" ? "Open your wallet" : "Deposit"}</CardTitle>
      {purchased && <Notice>Back from MoonPay? If you paid, your money usually arrives within minutes, and a bank transfer can take longer. This page updates by itself. MoonPay emails you the status.</Notice>}
      {wallet.status === "view_only" && <Notice>Deposits are off in view-only mode.</Notice>}
      {wallet.status === "activating" && <Notice>Opening your wallet on the Stellar network. This usually takes under 30 seconds.</Notice>}
      {wallet.status === "unfunded" && <FirstDeposit address={wallet.address} />}
      {wallet.status === "active" && (
        <QueryState query={setup}>{(data) => data.missing !== "0" ? <FirstDeposit address={wallet.address} missing={data.missing} /> : (
          <>
            <SetupPanel setup={data} pending={finish.isPending} error={finish.error} onFinish={() => finish.mutate(data)} enablePending={enableUsdc.isPending} enableError={enableUsdc.error} onEnable={() => enableUsdc.mutate()} />
            <ReadyToDeposit address={wallet.address} setup={data} />
          </>
        )}</QueryState>
      )}
    </Card>
  );
}
