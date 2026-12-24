"use client";

import { useNetwork } from "../hooks/use-network";

/** Marks test money as test money on every page. */
export function NetworkBadge() {
  return useNetwork().data === "testnet" ? <span className="sample-badge">Test network · not real money</span> : null;
}
