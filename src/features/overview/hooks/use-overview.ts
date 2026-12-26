"use client";

import { usePrivy } from "@privy-io/react-auth";
import { useQuery } from "@tanstack/react-query";
import { getPortfolio, getTransactions, getViewOnlyAccount } from "../services/overview-api";

export function useOverview() {
  const { ready, authenticated, user, getAccessToken } = usePrivy();
  const account = useQuery({
    queryKey: ["view-only-account", user?.id],
    enabled: ready && authenticated && !!user?.id,
    retry: false,
    queryFn: async ({ signal }) => {
      const token = await getAccessToken();
      if (!token) throw new Error("Your session has expired. Please sign in again.");
      return getViewOnlyAccount(token, signal);
    },
  });
  const address = authenticated && !account.isError ? account.data?.wallet.address : undefined;
  const portfolio = useQuery({ queryKey: ["view-only-portfolio", user?.id, address], enabled: !!address, retry: false, queryFn: ({ signal }) => getPortfolio(address!, signal) });
  const activity = useQuery({ queryKey: ["view-only-activity", user?.id, address], enabled: !!address, retry: false, queryFn: ({ signal }) => getTransactions(address!, signal) });
  return { ready, authenticated, account, portfolio, activity };
}
