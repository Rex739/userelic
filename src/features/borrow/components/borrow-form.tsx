"use client";

import Link from "next/link";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { amountField } from "@/lib/validation/fields";
import { AmountField } from "@/components/shared/amount-field";
import { DetailList } from "@/components/shared/detail-list";
import { Notice } from "@/components/shared/notice";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import type { PortfolioSummary } from "@/features/portfolio/lib/summarize";
import { formatUnits, formatUsd, parseUnits } from "@/lib/money";
import type { IdleFunds, LendingAction, LendingPosition } from "@/services/api/lending";
import { borrowLimit, MAX_LTV_PCT, safetyMarginPct, valueOf, yearlyInterest } from "../lib/loan-math";
import type { Offer } from "../lib/offers";
import { personalCapacity } from "../lib/personal-capacity";

interface BorrowFormProps {
  offer: Offer;
  summary: PortfolioSummary;
  /** The user's loan in this market, if any: new borrowing adds to it. */
  position: LendingPosition | undefined;
  /** Collateral already in the lending account. It is used first, so it is not sent twice. */
  idle: IdleFunds | undefined;
  open: boolean;
  busy: boolean;
  unavailableReason?: string;
  marketName: string;
  onSubmit: (action: LendingAction) => void;
  onCancel: () => void;
}

export function BorrowForm({ offer: { market, asset, cash }, summary, position, idle, open, busy, unavailableReason, marketName, onSubmit, onCancel }: BorrowFormProps) {
  const form = useForm({ resolver: zodResolver(z.object({ collateral: amountField(asset.decimals, { optional: true }), borrow: amountField(cash.decimals) })), defaultValues: { collateral: "", borrow: "" }, mode: "onChange" });
  const collateralText = useWatch({ control: form.control, name: "collateral" });
  const borrowText = useWatch({ control: form.control, name: "borrow" });
  const setCollateralText = (value: string) => form.setValue("collateral", value, { shouldValidate: true });
  const setBorrowText = (value: string) => form.setValue("borrow", value, { shouldValidate: true });

  const capacity = personalCapacity({ market, asset, cash, canDeposit: !!market.collateralBridge }, summary);
  const holding = idle ?? summary.rows.find((row) => row.assetId === asset.id);
  const balance = holding ? (holding.amount === null ? undefined : BigInt(holding.amount)) : 0n;
  const canReceive = summary.rows.some((row) => row.isCash);
  const collateral = parseUnits(collateralText, asset.decimals);
  const borrow = parseUnits(borrowText, cash.decimals);

  const added = collateral === undefined ? 0n : holding?.value != null && balance ? valueOf(collateral, balance, BigInt(holding.value)) : undefined;
  const existing = position ? (position.collateralValue === null || position.debtValue === null ? undefined : { collateral: BigInt(position.collateralValue), debt: BigInt(position.debtValue) }) : { collateral: 0n, debt: 0n };
  const priced = added !== undefined && existing !== undefined;
  const collateralValue = priced ? existing.collateral + added : 0n;
  const limit = priced ? borrowLimit({
    collateralValue, debtValue: existing.debt, available: BigInt(market.availableLiquidity ?? "0"), valueDecimals: summary.decimals, debtDecimals: cash.decimals,
  }) : 0n;
  const debtAfter = priced && borrow ? existing.debt + valueOf(borrow, 10n ** BigInt(cash.decimals), 10n ** BigInt(summary.decimals)) : 0n;
  const margin = safetyMarginPct(collateralValue, debtAfter, market.liquidationRatio);

  const smallestDeposit = idle ? 0n : BigInt(market.collateralBridge?.minDeposit ?? "0");
  const collateralSchema = amountField(asset.decimals, { optional: true, validate: (value) => balance !== undefined && value > balance ? `You have ${formatUnits(balance, asset.decimals)} ${asset.code}.` : value < smallestDeposit ? `The smallest amount is ${formatUnits(smallestDeposit, asset.decimals)} ${asset.code}.` : undefined });
  const minimum = BigInt(market.minBorrow ?? "0");
  const borrowSchema = amountField(cash.decimals, { validate: (value) => priced && collateralValue > 0n && value > limit ? `You can borrow up to ${formatUsd(limit, cash.decimals)}.` : value < minimum ? `The smallest loan is ${formatUsd(minimum, cash.decimals)}.` : undefined });
  const collateralError = collateralText ? collateralSchema.safeParse(collateralText).error?.issues[0]?.message : undefined;
  const borrowError = borrowText ? borrowSchema.safeParse(borrowText).error?.issues[0]?.message : undefined;
  const ready = open && !busy && canReceive && priced && collateralValue > 0n && !!borrow && !collateralError && !borrowError;

  return (
    <Card className="overview-card mb-6">
      <form className="grid gap-4 text-sm" onSubmit={form.handleSubmit(() => {
        if (ready) onSubmit({ type: "borrow", marketId: market.marketId, borrowAmount: borrow.toString(), ...(collateral ? { collateralAmount: collateral.toString(), ...(idle ? { fromAccount: true } : {}) } : {}) });
      })}>
        <CardTitle>Borrow against {marketName}</CardTitle>
        <p className="text-sm text-muted-foreground">{market.borrowAprPct === null ? "Interest rate unknown" : `${Number(market.borrowAprPct).toFixed(2)}% interest per year`}</p>
        <p className="text-muted-foreground">Market liquidity: {market.availableLiquidity === null ? "Unknown" : formatUsd(market.availableLiquidity, cash.decimals)}{capacity !== undefined && <> · Your estimated capacity: {formatUsd(capacity, cash.decimals)}</>}</p>
        <p className="text-xs text-muted-foreground">Estimate based on your current collateral and debt. Actual borrowing may be lower.</p>
        {unavailableReason && <Notice>{unavailableReason}</Notice>}
        <AmountField label={idle ? "Collateral, from your lending account" : position ? "Collateral to add (optional)" : "Collateral"} code={asset.code} decimals={asset.decimals} value={collateralText} onChange={setCollateralText} balance={balance} error={collateralError} disabled={busy} />
        <AmountField label="You borrow" code={cash.code} decimals={cash.decimals} value={borrowText} onChange={setBorrowText} error={borrowError} disabled={busy} />
        {!priced && <Notice>There is no current price for {asset.code}, so we cannot work out a safe loan. Please try again later.</Notice>}
        {priced && collateralValue > 0n && (
          <DetailList rows={[
            [`You can borrow up to (${MAX_LTV_PCT}% of value)`, formatUsd(limit, cash.decimals)],
            ["Interest per year", market.borrowAprPct === null ? "Unknown" : `${Number(market.borrowAprPct).toFixed(2)}%${borrow ? `, about ${formatUsd(yearlyInterest(borrow, market.borrowAprPct), cash.decimals)}` : ""}`],
            ["Transfer fee", market.borrowBridge ? formatUsd(market.borrowBridge.withdrawFee, cash.decimals) : "Shown before you confirm"],
            [`${asset.code} can fall by`, margin === undefined ? undefined : `${margin}% before it is sold`],
          ]} />
        )}
        <Notice>
          The interest rate changes over time. If {asset.code} loses too much value, it is sold to repay your loan. Loans are provided by Templar on the NEAR network.
        </Notice>
        {balance === 0n && !position && <Notice>You do not own any {asset.code} yet. <Link className="view-link" href={`/explore/${asset.contractId}`}>Buy {asset.code}</Link></Notice>}
        {!canReceive && <Notice>Enable USDC in your wallet to receive the loan. <Link className="view-link" href="/wallet">Open wallet</Link></Notice>}
        <div className="flex gap-2">
          <Button type="submit" size="lg" disabled={!ready}>{open ? "Borrow USDC" : unavailableReason ?? "Borrowing unavailable"}</Button>
          <Button type="button" size="lg" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}
