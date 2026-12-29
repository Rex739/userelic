"use client";

import { useQuery } from "@tanstack/react-query";
import { useAssets } from "@/features/explore/hooks/use-assets";
import { useWallet } from "@/features/wallet/hooks/use-wallet";
import { queryKeys } from "@/lib/query-keys";
import { getPortfolio } from "@/services/api/portfolio";
import { summarizePortfolio } from "../lib/summarize";

/** The signed-in user's holdings and totals. Reports the first failure of the reads it is made of. */
export function usePortfolio() {
  const wallet = useWallet();
  const assets = useAssets();
  const address = wallet.data?.wallet.address;
  const portfolio = useQuery({
    queryKey: queryKeys.portfolio(address),
    enabled: !!address,
    queryFn: () => getPortfolio(address!),
    refetchInterval: 60_000,
  });
  return {
    data: portfolio.data && assets.data ? summarizePortfolio(portfolio.data, assets.data) : undefined,
    /** When the balances were read. */
    updatedAt: portfolio.dataUpdatedAt,
    error: wallet.error ?? assets.error ?? portfolio.error,
    refetch: () => Promise.all([wallet, assets, portfolio].filter((query) => query.error).map((query) => query.refetch())),
  };
}
