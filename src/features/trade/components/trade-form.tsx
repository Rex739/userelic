"use client";

import Link from "next/link";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { amountField } from "@/lib/validation/fields";
import { AmountField } from "@/components/shared/amount-field";
import { Notice } from "@/components/shared/notice";
import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { TransactionLink } from "@/components/shared/transaction-link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { PortfolioSummary } from "@/features/portfolio/lib/summarize";
import { errorMessage } from "@/lib/error-message";
import { formatUnits, parseUnits } from "@/lib/money";
import type { Asset } from "@/services/api/assets";
import type { Side } from "@/services/api/swap";
import type { Me } from "@/services/api/wallet";
import { useQuote } from "../hooks/use-quote";
import { useTrade } from "../hooks/use-trade";
import { QuoteSummary } from "./quote-summary";

const stageText = { pricing: "Checking the price…", preparing: "Preparing your wallet…", trading: "Completing your trade…" } as const;

interface TradeFormProps { asset: Asset; cash: Asset; me: Me; summary: PortfolioSummary; initialSide: Side }

export function TradeForm({ asset, cash, me, summary, initialSide }: TradeFormProps) {
  const [side, setSide] = useState<Side>(initialSide);

  const { trade, stage } = useTrade(me.wallet.address);

  const [paid, received] = side === "buy" ? [cash, asset] : [asset, cash];
  const holding = summary.rows.find((row) => row.assetId === paid.id);
  const balance = holding ? (holding.amount === null ? undefined : BigInt(holding.amount)) : 0n;
  // The first purchase may require a separate setup payment from the same USDC balance.
  const setupFee = side === "buy" && me.setupFee.status === "due" ? me.setupFee : undefined;
  const schema = z.object({
    amount: amountField(paid.decimals, {
      validate: (value) =>
        balance !== undefined && value + BigInt(setupFee?.amount ?? "0") > balance
          ? `You need ${formatUnits(value + BigInt(setupFee?.amount ?? "0"), paid.decimals)} ${paid.code}${setupFee ? " including the setup fee" : ""}.`
          : undefined,
    }),
  });
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { amount: "" },
    mode: "onChange",
  });
  const text = useWatch({ control: form.control, name: "amount" });
  const setText = (value: string) => form.setValue("amount", value, { shouldValidate: true });
  const amount = parseUnits(text, paid.decimals);
  const quote = useQuote({ assetId: asset.id, side, amount });

  const amountError = text ? schema.shape.amount.safeParse(text).error?.issues[0]?.message : undefined;
  // During the debounce interval the visible quote can still belong to the previous amount.
  const ready = !!amount && !amountError && quote.isCurrent && quote.data?.risk.level !== "high" && me.wallet.status === "active" && !trade.isPending;

  const choose = (next: Side) => { setSide(next); setText(""); trade.reset(); };

  if (trade.data) {
    return (
      <Card className="overview-card grid gap-4">
        <Notice tone="success">{side === "buy" ? "Purchase" : "Sale"} complete. <TransactionLink hash={trade.data} /></Notice>
        <div className="flex gap-2">
          <Button asChild><Link href="/overview">View holdings</Link></Button>
          <Button variant="outline" onClick={() => choose(side)}>Trade again</Button>
        </div>
      </Card>
    );
  }

  return (
    <Card className="overview-card">
      <form className="grid gap-4" onSubmit={form.handleSubmit(() => {
        if (!ready || !quote.data) return;
        trade.mutate({
          input: { assetId: asset.id, side, amount: amount.toString() },
          agreed: { minOut: BigInt(quote.data.minOut), setupFee: BigInt(setupFee?.amount ?? "0") },
        }, { onError: () => void quote.refetch() });
      })}>
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Buy or sell">
          {(["buy", "sell"] as const).map((option) => (
            <Button key={option} type="button" variant={side === option ? "default" : "outline"} aria-pressed={side === option} disabled={trade.isPending} onClick={() => choose(option)}>
              {option === "buy" ? "Buy" : "Sell"}
            </Button>
          ))}
        </div>
        <AmountField label={side === "buy" ? "You pay" : "You sell"} code={paid.code} decimals={paid.decimals} value={text} disabled={trade.isPending}
          onChange={(value) => { setText(value); trade.reset(); }} balance={balance} error={amountError} />
        {amount && quote.isCurrent && quote.data && <QuoteSummary quote={quote.data} codeOut={received.code} setupFee={setupFee} />}
        {amount && quote.isFetching && !quote.isCurrent && <LoadingSkeleton label="Getting a price…" />}
        {amount && quote.error && <Notice tone="error">{errorMessage(quote.error)}</Notice>}
        {me.wallet.status !== "active" && me.wallet.status !== "view_only" && <Notice>Your wallet is not open on the Stellar network yet, so you can see prices but not trade.</Notice>}
        {side === "buy" && balance === 0n && <Notice>You need USDC to buy. <Link className="view-link" href="/wallet">Make a deposit</Link></Notice>}
        {trade.error && <Notice tone="error">{errorMessage(trade.error)}</Notice>}
        <Button type="submit" size="lg" disabled={!ready}>{trade.isPending ? stageText[stage] : `${side === "buy" ? "Buy" : "Sell"} ${asset.code}`}</Button>
      </form>
    </Card>
  );
}
