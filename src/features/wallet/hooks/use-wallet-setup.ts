"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useAccessToken } from "@/features/auth/hooks/use-access-token";
import { queryKeys } from "@/lib/query-keys";
import { submitAndConfirm } from "@/lib/stellar/submit";
import { getWalletSetup, submitWalletSetup, type Me, type WalletSetup } from "@/services/api/wallet";
import { useRefreshAccount } from "./use-refresh-account";
import { useSignStellar } from "./use-sign-stellar";

/** Also keeps the price and the transaction fresh: a transaction to sign expires after 5 minutes. */
const REFRESH_MS = 20_000;

/** What the wallet still needs before it can buy, and the one signature that finishes it. */
export function useWalletSetup({ address, status }: Me["wallet"]) {
  const accessToken = useAccessToken();
  const sign = useSignStellar();
  const refresh = useRefreshAccount();
  const setup = useQuery({
    queryKey: queryKeys.walletSetup(address),
    enabled: status === "active",
    queryFn: async () => getWalletSetup(await accessToken()),
    refetchInterval: REFRESH_MS,
  });
  const finish = useMutation({
    /** Signs the setup the user was looking at, so the amounts they agreed to are the ones sent. */
    mutationFn: async ({ signing }: WalletSetup) => {
      for (const request of signing) {
        const signedXdr = await sign(address, request);
        await submitAndConfirm(async () => submitWalletSetup(await accessToken(), signedXdr));
      }
    },
    onSettled: refresh,
  });
  return { setup, finish };
}
