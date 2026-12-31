"use client";

import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { amountField } from "@/lib/validation/fields";
import { AmountField } from "@/components/shared/amount-field";
import { AssetLabel } from "@/components/shared/asset-label";
import { DetailList } from "@/components/shared/detail-list";
import { Notice } from "@/components/shared/notice";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatUnits, formatUsd, parseUnits, unitsToDecimal } from "@/lib/money";
import type { Asset } from "@/services/api/assets";
import type { LendingAction, LendingPosition } from "@/services/api/lending";
import { lenders } from "../lib/lenders";
import { fullRepayment, safetyMarginPct, withdrawable } from "../lib/loan-math";

interface LoanCardProps {
  position: LendingPosition;
  asset: Asset;
  cash: Asset;
  cashBalance: bigint | undefined;
  valueDecimals: number;
  liquidationRatio: string | null;
  /** Cost of sending collateral back to Stellar. Undefined when it is not known until the transfer is prepared. */
  withdrawFee: string | undefined;
  open: boolean;
  busy: boolean;
  onSubmit: (action: LendingAction) => void;
}

export function LoanCard({ position, asset, cash, cashBalance, valueDecimals, liquidationRatio, withdrawFee, open, busy, onSubmit }: LoanCardProps) {
  const debt = BigInt(position.debt.amount);
  const collateral = BigInt(position.collateral.amount);
  const [action, setAction] = useState<"repay" | "withdraw">();

  const collateralValue = position.collateralValue === null ? null : BigInt(position.collateralValue);
  const debtValue = position.debtValue === null ? null : BigInt(position.debtValue);
  const margin = collateralValue !== null && debtValue !== null ? safetyMarginPct(collateralValue, debtValue, liquidationRatio) : undefined;

  const repaying = action === "repay";
  const unit = repaying ? cash : asset;
  const decimals = repaying ? position.debt.decimals : position.collateral.decimals;
  const max = repaying ? fullRepayment(debt) : withdrawable(collateral, collateralValue, debtValue, debt);
  const direct = position.provider === "xoxno"; // on Stellar itself: no transfer, and nothing is left in between
  // XOXNO takes what is owed and returns the rest, so a wallet that covers just the debt can clear it.
  const most = max !== undefined && repaying && direct && cashBalance !== undefined && cashBalance >= debt && cashBalance < max ? cashBalance : max;
  const schema = z.object({
    amount: amountField(decimals, {
      validate: (value) => {
        if (max !== undefined && value > max) {
          return `The most you can ${repaying ? "repay" : "take back"} is ${formatUnits(max, decimals)} ${unit.code}.`;
        }
        if (repaying && cashBalance !== undefined && value > cashBalance) {
          return `You have ${formatUnits(cashBalance, cash.decimals)} ${cash.code}.`;
        }
        return undefined;
      },
    }),
  });
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { amount: "" },
    mode: "onChange",
  });
  const text = useWatch({ control: form.control, name: "amount" });
  const setText = (value: string) => form.setValue("amount", value, { shouldValidate: true });
  const amount = parseUnits(text, decimals);
  const error = text ? schema.shape.amount.safeParse(text).error?.issues[0]?.message : undefined;
  const ready = open && !busy && !!amount && !error && max !== undefined;
  const choose = (next: typeof action) => { setAction(next); setText(""); };

  return (
    <Card className="overview-card grid content-start gap-4 text-sm">
      <AssetLabel code={asset.code} detail={`Collateral with ${lenders[position.provider].name}`} />
      <DetailList rows={[
        ["You owe", `${formatUnits(debt, position.debt.decimals)} ${cash.code}`],
        ["Collateral", `${formatUnits(collateral, position.collateral.decimals)} ${asset.code}${collateralValue === null ? "" : ` (${formatUsd(collateralValue, valueDecimals)})`}`],
        [`${asset.code} can fall by`, debt === 0n ? undefined : margin === undefined ? "Unknown" : `${margin}% before it is sold`],
      ]} />
      {margin !== undefined && margin < 15 && <Notice tone="error">Your collateral is close to being sold. Repay part of the loan to lower the risk.</Notice>}
      <div className="flex gap-2" role="group" aria-label="Manage loan">
        {debt > 0n && <Button variant={repaying ? "default" : "outline"} aria-pressed={repaying} disabled={busy} onClick={() => choose("repay")}>Repay</Button>}
        <Button variant={action === "withdraw" ? "default" : "outline"} aria-pressed={action === "withdraw"} disabled={busy} onClick={() => choose("withdraw")}>Take back collateral</Button>
      </div>
      {action && (
        <form className="grid gap-3" onSubmit={form.handleSubmit(() => {
          if (ready) onSubmit({ type: action, marketId: position.marketId, amount: amount.toString() });
        })}>
          <AmountField label={repaying ? "You repay" : "You take back"} code={unit.code} decimals={decimals} value={text} onChange={setText} balance={repaying ? cashBalance : undefined} error={error} disabled={busy} />
          {max !== undefined && max > 0n && (
            <button type="button" className="view-link cursor-pointer justify-self-start" disabled={busy} onClick={() => setText(unitsToDecimal(most ?? max, decimals))}>
              {repaying ? "Repay everything" : `Take back the most possible (${formatUnits(max, decimals)} ${asset.code})`}
            </button>
          )}
          {!repaying && !direct && <p className="text-muted-foreground">Transfer fee: {withdrawFee === undefined ? "shown before you confirm" : `${formatUnits(withdrawFee, decimals)} ${asset.code}`}.</p>}
          {repaying && <p className="text-muted-foreground">Repaying everything sends 0.1% extra to cover interest added on the way. {direct ? "What is not needed comes back to your wallet." : "Anything left over stays in your lending account, and you can send it back."}</p>}
          {!repaying && max === undefined && <Notice>There is no current price for {asset.code}, so repay the loan before taking collateral back.</Notice>}
          <Button type="submit" disabled={!ready}>{open ? (repaying ? "Repay loan" : "Take back collateral") : "Not open yet"}</Button>
        </form>
      )}
    </Card>
  );
}
