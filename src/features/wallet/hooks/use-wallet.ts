"use client";

import { usePrivy } from "@privy-io/react-auth";
import { useQuery } from "@tanstack/react-query";
import { useAccessToken } from "@/features/auth/hooks/use-access-token";
import { queryKeys } from "@/lib/query-keys";
import { ensureWallet } from "@/services/api/wallet";

/** The signed-in user and their wallet, created by the backend on first use. Polls until it is open on Stellar. */
export function useWallet() {
  const { ready, authenticated, user } = usePrivy();
  const accessToken = useAccessToken();
  return useQuery({
    queryKey: queryKeys.me(user?.id),
    enabled: ready && authenticated && !!user,
    queryFn: async () => ensureWallet(await accessToken()),
    refetchInterval: (query) => (query.state.data?.wallet.status === "activating" ? 3000 : false),
  });
}
