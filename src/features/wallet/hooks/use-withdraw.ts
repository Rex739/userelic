"use client";

import { useMutation } from "@tanstack/react-query";
import { useAccessToken } from "@/features/auth/hooks/use-access-token";
import { submitAndConfirm } from "@/lib/stellar/submit";
import { buildWithdrawal, submitWithdrawal, type WithdrawInput } from "@/services/api/wallet";
import { useRefreshAccount } from "./use-refresh-account";
import { useSignStellar } from "./use-sign-stellar";

/** Sends an asset out of the wallet; resolves to the transaction hash. */
export function useWithdraw(address: string) {
  const accessToken = useAccessToken();
  const sign = useSignStellar();
  const refresh = useRefreshAccount();
  return useMutation({
    mutationFn: async (input: WithdrawInput) => {
      const [request] = await buildWithdrawal(await accessToken(), input);
      if (!request) throw new Error("There was nothing to send. Please try again.");
      const signedXdr = await sign(address, request);
      return submitAndConfirm(async () => submitWithdrawal(await accessToken(), signedXdr));
    },
    onSettled: refresh,
  });
}
