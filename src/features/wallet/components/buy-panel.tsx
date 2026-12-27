"use client";

import { Notice } from "@/components/shared/notice";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/error-message";
import { formatUnits } from "@/lib/money";
import type { PurchaseCode } from "@/services/api/purchases";
import { usePurchase } from "../hooks/use-purchase";

/** Buying with a card or bank transfer. Shows nothing while it is not offered: a deposit always works. */
export function BuyPanel({ code }: { code: PurchaseCode }) {
  const { options, start } = usePurchase();
  const option = options.find((item) => item.code === code);
  if (!option) return null;
  const leaving = start.isPending || start.isSuccess;
  return (
    <section className="grid gap-3 rounded-lg border p-4">
      <h3 className="font-medium">Buy {code} with a card or bank transfer</h3>
      <p className="text-muted-foreground">
        From {formatUnits(option.min, option.decimals)} {code}. You pay on MoonPay&apos;s site, which checks your identity and shows its price and fees first. The {code} goes straight to your wallet, usually within minutes.
      </p>
      <Button className="justify-self-start" disabled={leaving} onClick={() => start.mutate(code)}>{leaving ? "Opening MoonPay…" : "Continue to MoonPay"}</Button>
      {!!start.error && <Notice tone="error">{errorMessage(start.error)}</Notice>}
    </section>
  );
}
