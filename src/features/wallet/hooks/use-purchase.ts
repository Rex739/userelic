"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useAccessToken } from "@/features/auth/hooks/use-access-token";
import { queryKeys } from "@/lib/query-keys";
import { getPurchases, startPurchase, type PurchaseCode } from "@/services/api/purchases";
import { checkoutUrl } from "../lib/checkout-url";

/** Buying by card or bank: what is for sale, and leaving for the provider's payment page. */
export function usePurchase() {
  const accessToken = useAccessToken();
  const purchases = useQuery({ queryKey: queryKeys.purchases, queryFn: getPurchases, staleTime: 10 * 60_000 });
  const start = useMutation({
    mutationFn: async (code: PurchaseCode) => window.location.assign(checkoutUrl(await startPurchase(await accessToken(), code))),
  });
  return { options: purchases.data?.options ?? [], start };
}
