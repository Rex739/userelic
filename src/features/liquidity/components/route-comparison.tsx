"use client";

import Link from "next/link";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { amountField } from "@/lib/validation/fields";
import { AmountField } from "@/components/shared/amount-field";
import { QueryState } from "@/components/shared/query-state";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { SelectMenu, SelectMenuContent, SelectMenuItem, SelectMenuTrigger, SelectMenuValue } from "@/components/ui/select-menu";
import { lenders } from "@/features/borrow/lib/lenders";
import type { HoldingRow } from "@/features/portfolio/lib/summarize";
import { formatUsd, parseUnits, unitsToDecimal } from "@/lib/money";
import type { Asset } from "@/services/api/assets";
import type { Lender } from "@/services/api/lending";
import type { LiquidityRoute } from "@/services/api/liquidity";
import { useRoutes } from "../hooks/use-routes";
import { routeTitle, settlementText, unavailableText } from "../lib/route-text";

const USDC_DECIMALS = 7;

function RouteCard({ route, asset }: { route: LiquidityRoute; asset: Asset }) {
  return (
    <Card className="overview-card grid content-start gap-2 text-sm">
      <CardTitle>{routeTitle[route.kind]}</CardTitle>
      {route.available ? (
        <>
          <p className="portfolio-value text-2xl!">{formatUsd(route.usdcOut, USDC_DECIMALS)}</p>
          <p className="text-muted-foreground">{settlementText[route.settlement]} · {route.risk} risk{route.kind === "borrow" && route.provider in lenders ? ` · ${lenders[route.provider as Lender].name}` : ""}</p>
          {route.kind === "borrow" && <p className="text-muted-foreground">You keep {asset.code} but owe interest until you repay.</p>}
          {route.kind === "borrow" && <Button asChild variant="outline" className="mt-2 justify-self-start"><Link href="/borrow">See loans</Link></Button>}
          {route.kind === "sell" && <Button asChild className="mt-2 justify-self-start"><Link href={`/explore/${asset.contractId}?side=sell`}>Sell {asset.code}</Link></Button>}
        </>
      ) : <p className="text-muted-foreground">{unavailableText(route.unavailableReason)}</p>}
    </Card>
  );
}

export function RouteComparison({ rows }: { rows: HoldingRow[] }) {
  const [row, setRow] = useState(rows[0]!);
  const balance = BigInt(row.amount ?? "0");
  const schema = z.object({
    assetId: z.string().refine((id) => rows.some((item) => item.assetId === id), "Choose an investment."),
    amount: amountField(row.decimals, {
      validate: (value) =>
        value > balance ? "This is more than you hold." : undefined,
    }),
  });
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { assetId: row.assetId, amount: unitsToDecimal(row.amount ?? "0", row.decimals) },
    mode: "onChange",
  });
  const text = useWatch({ control: form.control, name: "amount" });
  const setText = (value: string) => form.setValue("amount", value, { shouldValidate: true });
  const amount = parseUnits(text, row.decimals);
  const error = text ? schema.shape.amount.safeParse(text).error?.issues[0]?.message : undefined;
  const routes = useRoutes(row.assetId, error ? undefined : amount);

  return (
    <>
      <Card className="overview-card mb-4 grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="liquidity-asset">Investment</FieldLabel>
          <SelectMenu value={row.assetId} onValueChange={(assetId) => {
            const next = rows.find((item) => item.assetId === assetId);
            if (!next) return;
            setRow(next);
            form.setValue("assetId", next.assetId, { shouldValidate: true });
            setText(unitsToDecimal(next.amount ?? "0", next.decimals));
          }}>
            <SelectMenuTrigger id="liquidity-asset" className="w-full">
              <SelectMenuValue />
            </SelectMenuTrigger>
            <SelectMenuContent>
              {rows.map((item) => (
                <SelectMenuItem key={item.assetId} value={item.assetId}>
                  {item.code} · {item.asset.exposure}
                </SelectMenuItem>
              ))}
            </SelectMenuContent>
          </SelectMenu>
        </Field>
        <AmountField label="Amount" code={row.code} decimals={row.decimals} value={text} onChange={setText} balance={balance} error={error} />
      </Card>
      {amount && !error && (
        <QueryState query={routes} loading="Comparing your options…" variant="cards">{(list) => (
          <div className="grid gap-4 md:grid-cols-3">{list.map((route, index) => <RouteCard key={`${route.kind}-${index}`} route={route} asset={row.asset} />)}</div>
        )}</QueryState>
      )}
    </>
  );
}
