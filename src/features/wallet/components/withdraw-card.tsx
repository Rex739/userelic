"use client";

import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { amountField, memoFields, stellarAddress } from "@/lib/validation/fields";
import { integerInput } from "@/lib/validation/numeric-input";
import { AmountField } from "@/components/shared/amount-field";
import { Notice } from "@/components/shared/notice";
import { TransactionLink } from "@/components/shared/transaction-link";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SelectMenu, SelectMenuContent, SelectMenuItem, SelectMenuTrigger, SelectMenuValue } from "@/components/ui/select-menu";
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

  const [reviewing, setReviewing] = useState(false);
  const withdraw = useWithdraw(address);

  const row = sendable.find((item) => item.assetId === assetId) ?? sendable[0];
  const balance = BigInt(row?.amount ?? "0");
  const schema = z.object({
    assetId: z.string().refine((id) => sendable.some((item) => item.assetId === id), "Choose an available asset."),
    amount: amountField(row?.decimals ?? 7, {
      validate: (value) =>
        value > balance
          ? `You have ${formatUnits(balance, row?.decimals ?? 7)} ${row?.code ?? ""}.`
          : undefined,
    }),
    destination: stellarAddress,
  }).and(memoFields);
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { assetId: row?.assetId ?? "", amount: "", destination: "", memo: "", memoType: "text" as MemoType },
    mode: "onChange",
  });
  const amount = useWatch({ control: form.control, name: "amount" });
  const destination = useWatch({ control: form.control, name: "destination" });
  const memo = useWatch({ control: form.control, name: "memo" });
  const memoType = useWatch({ control: form.control, name: "memoType" });
  const setAmount = (value: string) => form.setValue("amount", value, { shouldValidate: true });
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

  const units = parseUnits(amount, row.decimals);
  const validation = schema.safeParse({ assetId: row.assetId, amount, destination, memo, memoType });
  const errors = validation.success ? {} : validation.error.flatten().fieldErrors;
  const amountError = amount ? errors.amount?.[0] : undefined;
  const valid = validation.success && !!units;
  // Freeze the reviewed destination, amount and memo until the user edits or submits the transfer.
  const locked = reviewing || withdraw.isPending;

  return (
    <Card className="overview-card">
      <form className="grid content-start gap-4 text-sm" onSubmit={(event) => {
        form.setValue("assetId", row.assetId);
        void form.handleSubmit(() => {
        if (!valid) return;
        if (!reviewing) return setReviewing(true);
        withdraw.mutate({ assetId: row.assetId, amount: units.toString(), destination: destination.trim(), ...(memo.trim() ? { memo: { type: memoType, value: memo.trim() } } : {}) },
          { onError: () => setReviewing(false) });
        })(event);
      }}>
        <CardTitle>Withdraw</CardTitle>
        {sendable.length > 1 && (
          <Field>
            <FieldLabel htmlFor="withdraw-asset">Asset</FieldLabel>
            <Select id="withdraw-asset" value={row.assetId} disabled={locked} onChange={(event) => { setAssetId(event.target.value); form.setValue("assetId", event.target.value, { shouldValidate: true }); setAmount(""); }}>
              {sendable.map((item) => <option key={item.assetId} value={item.assetId}>{item.code}</option>)}
            </Select>
          </Field>
        )}
        <AmountField label="Amount" code={row.code} decimals={row.decimals} value={amount} onChange={setAmount} balance={balance} error={amountError} disabled={locked} />
        <Field>
          <FieldLabel htmlFor="withdraw-destination">Stellar address</FieldLabel>
          <Input id="withdraw-destination" autoComplete="off" spellCheck={false} placeholder="G…" value={destination} disabled={locked} aria-invalid={!!destination && !!errors.destination} aria-describedby={destination && errors.destination ? "withdraw-destination-error" : undefined} onChange={(event) => form.setValue("destination", event.target.value, { shouldValidate: true })} />
          {destination && errors.destination && <FieldError id="withdraw-destination-error">{errors.destination[0]}</FieldError>}
        </Field>
        <Field>
          <FieldLabel htmlFor="withdraw-memo">Memo (optional)</FieldLabel>
          <div className="flex gap-2">
            <SelectMenu value={memoType} disabled={locked} onValueChange={(value: MemoType) => form.setValue("memoType", value, { shouldValidate: true })}>
              <SelectMenuTrigger aria-label="Memo type" className="w-28 shrink-0"><SelectMenuValue /></SelectMenuTrigger>
              <SelectMenuContent>
                <SelectMenuItem value="text">Text</SelectMenuItem>
                <SelectMenuItem value="id">Number</SelectMenuItem>
              </SelectMenuContent>
            </SelectMenu>
            <Input id="withdraw-memo" autoComplete="off" inputMode={memoType === "id" ? "numeric" : "text"} value={memo} disabled={locked} aria-invalid={!!errors.memo} aria-describedby={errors.memo ? "withdraw-memo-error" : undefined} onChange={(event) => { const next = event.target.value; if (memoType === "text" || integerInput(next) || (!integerInput(memo) && next.length < memo.length)) form.setValue("memo", next, { shouldValidate: true }); }} />
          </div>
          {errors.memo && <FieldError id="withdraw-memo-error">{errors.memo[0]}</FieldError>}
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
