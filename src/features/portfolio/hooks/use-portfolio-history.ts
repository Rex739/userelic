"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useAccessToken } from "@/features/auth/hooks/use-access-token";
import { useWallet } from "@/features/wallet/hooks/use-wallet";
import { queryKeys } from "@/lib/query-keys";
import { getPortfolioHistory, type HistoryRange } from "@/services/api/portfolio";

/** What the signed-in user's portfolio was worth over time. */
export function usePortfolioHistory(range: HistoryRange) {
  const accessToken = useAccessToken();
  const wallet = useWallet().data?.wallet;
  return useQuery({
    queryKey: queryKeys.history(wallet?.address, range),
    enabled: wallet?.status === "active",
    queryFn: async () => getPortfolioHistory(await accessToken(), range),
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
  });
}
