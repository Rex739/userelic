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
export function SetupPanel({ setup, pending, error, onFinish, enablePending, enableError, onEnable }: { setup: WalletSetup; pending: boolean; error: unknown; onFinish: () => void; enablePending: boolean; enableError: unknown; onEnable: () => void }) {
  const step = setupStep(setup);
  if (step === "top_up" || step === "done") return null;
  return (
    <div className="grid gap-4">
      {!setup.usdcReady && <>
        <p>Enable USDC to receive deposits in your wallet.</p>
        <Button disabled={pending || enablePending} onClick={onEnable}>{enablePending ? "Enabling USDC…" : "Enable USDC deposits"}</Button>
        {!!enableError && <Notice tone="error">Could not enable USDC deposits. {errorMessage(enableError)}</Notice>}
      </>}
      {step === "no_price" && <Notice>You have {xlm(setup.convert)} to spare, but there is no fair price for it right now. Please try again later.</Notice>}
      {step === "convert" ? (
        <>
          <p>You can optionally convert spare XLM to USDC.</p>
          <DetailList rows={[
            ["You convert", xlm(setup.convert)],
            ["You receive about", usdc(setup.receive!)],
            ["At least", usdc(setup.minReceive!)],
            ["Kept as app reserve and fee buffer", xlm(setup.keep)],
          ]} />
        </>
      ) : step === "enable" && setup.convert !== "0" ? <Notice>There is no fair price for your XLM right now. You can convert it later.</Notice> : null}
      {step === "convert" && <Button variant="outline" disabled={pending || enablePending} onClick={onFinish}>{pending ? "Working on it…" : "Convert XLM to USDC"}</Button>}
      {!!error && <Notice tone="error">{errorMessage(error)}</Notice>}
    </div>
  );
}
