"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Notice } from "@/components/shared/notice";
import { useWallet } from "../hooks/use-wallet";

/** Shown on every page while the wallet cannot be used: before the first deposit, or when the backend is view only. */
export function WalletNotice() {
  const wallet = useWallet().data?.wallet;
  const status = wallet?.status;
  const pathname = usePathname();
  if (status === "view_only") {
    return <Notice className="mb-6">View only. This is live data from someone else&apos;s public Stellar account, not your own money. Buying, selling, deposits and withdrawals are off.<span className="mt-1 block text-xs break-all">Shared account: {wallet?.address}</span></Notice>;
  }
  if (status === "unfunded" && pathname !== "/wallet") {
    return <Notice className="mb-6">Your wallet opens with your first deposit. <Link className="view-link" href="/wallet">Make a deposit</Link></Notice>;
  }
  return null;
}
