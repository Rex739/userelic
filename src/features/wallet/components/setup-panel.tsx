"use client";

import { DetailList } from "@/components/shared/detail-list";
import { Notice } from "@/components/shared/notice";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/error-message";
import { formatUnits } from "@/lib/money";
import type { WalletSetup } from "@/services/api/wallet";
import { setupStep } from "../lib/setup-step";

const DECIMALS = 7;
const xlm = (units: string) => `${formatUnits(units, DECIMALS)} XLM`;
const usdc = (units: string) => `${formatUnits(units, DECIMALS, { minFraction: 2 })} USDC`;

/** The signature a wallet needs next, if any: turning on USDC, converting spare XLM, or both at once. */
export function SetupPanel({ setup, pending, error, onFinish }: { setup: WalletSetup; pending: boolean; error: unknown; onFinish: () => void }) {
  const step = setupStep(setup);
  if (step === "top_up" || step === "done") return null;
  if (step === "no_price") return <Notice>You have {xlm(setup.convert)} to spare, but there is no fair price for it right now. Please try again later.</Notice>;
  return (
    <div className="grid gap-4">
      {step === "convert" ? (
        <>
          <p>{setup.usdcReady ? "You have spare XLM. Turn it into USDC to invest it." : "Your deposit has arrived. Turn it into USDC, which is what you invest with."}</p>
          <DetailList rows={[
            ["You convert", xlm(setup.convert)],
            ["You receive about", usdc(setup.receive!)],
            ["At least", usdc(setup.minReceive!)],
            ["Kept as app reserve and fee buffer", xlm(setup.keep)],
          ]} />
        </>
      ) : (
        <>
          <p>Your wallet is open. Enable USDC once to allow your wallet to receive it. Until then, USDC transfers to your wallet will be rejected.</p>
          {setup.convert !== "0" && <Notice>There is no fair price for your XLM right now. You can convert it later.</Notice>}
        </>
      )}
      <Button disabled={pending} onClick={onFinish}>{pending ? "Working on it…" : step === "convert" ? "Convert to USDC" : "Enable USDC"}</Button>
      {!!error && <Notice tone="error">{errorMessage(error)}</Notice>}
    </div>
  );
}
