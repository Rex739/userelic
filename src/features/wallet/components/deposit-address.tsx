"use client";

import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import { Button } from "@/components/ui/button";

/** The wallet's address to copy or scan. Say which asset to send, and on which network, next to it. */
export function DepositAddress({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="grid justify-items-start gap-3">
      {/* Dark on white with a border of its own, so cameras can read it on any background. */}
      <QRCodeSVG value={address} size={144} marginSize={2} title="Your wallet address as a QR code" className="rounded-lg" />
      <code className="w-full rounded-lg bg-muted px-3 py-2 text-xs break-all">{address}</code>
      <Button variant="outline" onClick={async () => { await navigator.clipboard.writeText(address); setCopied(true); }}>
        {copied ? "Address copied" : "Copy address"}
      </Button>
    </div>
  );
}
