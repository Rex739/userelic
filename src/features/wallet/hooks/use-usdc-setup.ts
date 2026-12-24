"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useAccessToken } from "@/features/auth/hooks/use-access-token";
import { queryKeys } from "@/lib/query-keys";
import { submitAndConfirm } from "@/lib/stellar/submit";
import { getUsdcSetup, submitUsdcSetup, type Me } from "@/services/api/wallet";
import { useRefreshAccount } from "./use-refresh-account";
import { useSignStellar } from "./use-sign-stellar";

/** Whether the wallet can receive USDC, and the one-off approval that lets it. */
export function useUsdcSetup({ address, status }: Me["wallet"]) {
  const accessToken = useAccessToken();
  const sign = useSignStellar();
  const refresh = useRefreshAccount();
  const setup = useQuery({
    queryKey: queryKeys.usdcSetup(address),
    enabled: status === "active",
    queryFn: async () => getUsdcSetup(await accessToken()),
  });
  const enable = useMutation({
    mutationFn: async () => {
      const { signing } = await getUsdcSetup(await accessToken()); // read again: a transaction to sign expires
      for (const request of signing) {
        const signedXdr = await sign(address, request);
        await submitAndConfirm(async () => submitUsdcSetup(await accessToken(), signedXdr));
      }
    },
    onSettled: refresh,
  });
  return { setup, enable };
}
