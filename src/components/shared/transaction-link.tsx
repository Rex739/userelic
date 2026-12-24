"use client";

import { useNetwork } from "@/features/app-shell/hooks/use-network";
import { transactionUrl } from "@/lib/stellar/explorer";

/** Link to the public record of a transaction. */
export function TransactionLink({ hash }: { hash: string }) {
  const network = useNetwork().data;
  if (!network) return null;
  return <a className="view-link" href={transactionUrl(network, hash)} target="_blank" rel="noreferrer">View on Stellar</a>;
}
