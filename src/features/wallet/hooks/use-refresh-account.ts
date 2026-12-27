"use client";

import { useQueryClient } from "@tanstack/react-query";

/** Call after anything that moves money, so balances, fees and activity are read again. */
export function useRefreshAccount() {
  const client = useQueryClient();
  return () => Promise.all(["portfolio", "activity", "me", "wallet-setup"].map((key) => client.invalidateQueries({ queryKey: [key] })));
}
