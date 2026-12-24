"use client";

import { useState } from "react";
import { Notice } from "@/components/shared/notice";
import { QueryState } from "@/components/shared/query-state";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { errorMessage } from "@/lib/error-message";
import type { Me } from "@/services/api/wallet";
import { useUsdcSetup } from "../hooks/use-usdc-setup";

const statusText = {
  activating: "Opening your wallet on the Stellar network. This usually takes under 30 seconds.",
  unfunded: "Your wallet is created but not open on the Stellar network yet, so it cannot receive money.",
  view_only: "Deposits are off in view-only mode.",
} as const;

export function DepositCard({ wallet }: { wallet: Me["wallet"] }) {
  const { setup, enable } = useUsdcSetup(wallet);
  const [copied, setCopied] = useState(false);

  return (
    <Card className="overview-card grid content-start gap-4 text-sm">
      <CardTitle>Deposit USDC</CardTitle>
      {wallet.status !== "active" ? <Notice>{statusText[wallet.status]}</Notice> : (
        <QueryState query={setup}>{({ ready }) => ready ? (
          <>
            <p>Send USDC on the <strong>Stellar network</strong> to this address. USDC sent on any other network will be lost.</p>
            <code className="rounded-lg bg-muted px-3 py-2 text-xs break-all">{wallet.address}</code>
            <Button variant="outline" onClick={async () => { await navigator.clipboard.writeText(wallet.address); setCopied(true); }}>
              {copied ? "Address copied" : "Copy address"}
            </Button>
          </>
        ) : (
          <>
            <p>Turn on USDC once before your first deposit. Until then, USDC sent to your wallet is rejected.</p>
            <Button disabled={enable.isPending} onClick={() => enable.mutate()}>{enable.isPending ? "Turning on USDC…" : "Turn on USDC"}</Button>
            {enable.error && <Notice tone="error">{errorMessage(enable.error)}</Notice>}
          </>
        )}</QueryState>
      )}
    </Card>
  );
}
