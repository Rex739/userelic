"use client";

import { Notice } from "@/components/shared/notice";
import { useWallet } from "../hooks/use-wallet";

/** Says on every page that the account shown is not the user's own, when the backend runs in view-only mode. */
export function ViewOnlyNotice() {
  if (useWallet().data?.wallet.status !== "view_only") return null;
  return <Notice className="mb-6">View only. This is live data from someone else&apos;s public Stellar account, not your own money. Buying, selling, deposits and withdrawals are off.</Notice>;
}
