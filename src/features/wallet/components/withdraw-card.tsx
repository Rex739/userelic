"use client";

import { useState } from "react";
import { AmountField } from "@/components/shared/amount-field";
import { Notice } from "@/components/shared/notice";
import { TransactionLink } from "@/components/shared/transaction-link";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import type { HoldingRow } from "@/features/portfolio/lib/summarize";
import { errorMessage } from "@/lib/error-message";
import { formatUnits, parseUnits } from "@/lib/money";
import { shortAddress } from "@/lib/stellar/explorer";
import type { WithdrawInput } from "@/services/api/wallet";
import { useWithdraw } from "../hooks/use-withdraw";

type MemoType = NonNullable<WithdrawInput["memo"]>["type"];

/** Assets with an issuer are classic Stellar assets; the others cannot be sent yet, only sold. */
const canSend = (row: HoldingRow) => !!row.asset.issuer && row.amount !== null && row.amount !== "0";

export function WithdrawCard({ address, rows }: { address: string; rows: HoldingRow[] }) {
  const sendable = rows.filter(canSend);
  const [assetId, setAssetId] = useState<string>();
  const [amount, setAmount] = useState("");
  const [destination, setDestination] = useState("");
  const [memo, setMemo] = useState("");
  const [memoType, setMemoType] = useState<MemoType>("text");
  const [reviewing, setReviewing] = useState(false);
  const withdraw = useWithdraw(address);

  const row = sendable.find((item) => item.assetId === assetId) ?? sendable[0];
  if (withdraw.data) {
    return (
      <Card className="overview-card grid content-start gap-4 text-sm">
        <CardTitle>Withdraw</CardTitle>
        <Notice tone="success">Sent. <TransactionLink hash={withdraw.data} /></Notice>
        <Button variant="outline" onClick={() => { withdraw.reset(); setAmount(""); setReviewing(false); }}>Make another withdrawal</Button>
      </Card>
    );
  }
  if (!row) {
    return (
      <Card className="overview-card grid content-start gap-4 text-sm">
        <CardTitle>Withdraw</CardTitle>
        <Notice>You have nothing to withdraw yet.</Notice>
      </Card>
    );
  }

  const balance = BigInt(row.amount ?? "0");
  const units = parseUnits(amount, row.decimals);
  const amountError = amount && !units ? "Enter a valid amount." : units && units > balance ? `You have ${formatUnits(balance, row.decimals)} ${row.code}.` : undefined;
  const valid = !!units && !amountError && /^G[A-Z2-7]{55}$/.test(destination.trim());
  const locked = reviewing || withdraw.isPending;

  return (
    <Card className="overview-card">
      <form className="grid content-start gap-4 text-sm" onSubmit={(event) => {
        event.preventDefault();
        if (!valid) return;
        if (!reviewing) return setReviewing(true);
        withdraw.mutate({ assetId: row.assetId, amount: units.toString(), destination: destination.trim(), ...(memo.trim() ? { memo: { type: memoType, value: memo.trim() } } : {}) },
          { onError: () => setReviewing(false) });
      }}>
        <CardTitle>Withdraw</CardTitle>
        {sendable.length > 1 && (
          <Field>
            <FieldLabel htmlFor="withdraw-asset">Asset</FieldLabel>
            <Select id="withdraw-asset" value={row.assetId} disabled={locked} onChange={(event) => { setAssetId(event.target.value); setAmount(""); }}>
              {sendable.map((item) => <option key={item.assetId} value={item.assetId}>{item.code}</option>)}
            </Select>
          </Field>
        )}
        <AmountField label="Amount" code={row.code} decimals={row.decimals} value={amount} onChange={setAmount} balance={balance} error={amountError} disabled={locked} />
        <Field>
          <FieldLabel htmlFor="withdraw-destination">Stellar address</FieldLabel>
          <Input id="withdraw-destination" autoComplete="off" spellCheck={false} placeholder="G…" value={destination} disabled={locked} onChange={(event) => setDestination(event.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor="withdraw-memo">Memo (optional)</FieldLabel>
          <div className="flex gap-2">
            <Select aria-label="Memo type" className="w-28" value={memoType} disabled={locked} onChange={(event) => setMemoType(event.target.value as MemoType)}>
              <option value="text">Text</option>
              <option value="id">Number</option>
            </Select>
            <Input id="withdraw-memo" autoComplete="off" value={memo} disabled={locked} onChange={(event) => setMemo(event.target.value)} />
          </div>
          <FieldDescription>Sending to an exchange? Copy the memo it gives you, or your money may be lost.</FieldDescription>
        </Field>
        {reviewing && units && (
          <Notice>
            Send <strong>{formatUnits(units, row.decimals, { maxFraction: row.decimals })} {row.code}</strong> to <strong>{shortAddress(destination.trim())}</strong>
            {memo.trim() ? <> with memo <strong>{memo.trim()}</strong></> : " with no memo"}. This cannot be undone.
          </Notice>
        )}
        {withdraw.error && <Notice tone="error">{errorMessage(withdraw.error)}</Notice>}
        <div className="flex gap-2">
          <Button type="submit" disabled={!valid || withdraw.isPending}>{withdraw.isPending ? "Sending…" : reviewing ? "Confirm and send" : "Review withdrawal"}</Button>
          {reviewing && !withdraw.isPending && <Button type="button" variant="outline" onClick={() => setReviewing(false)}>Edit</Button>}
        </div>
      </form>
    </Card>
  );
}
