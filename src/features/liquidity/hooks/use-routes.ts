"use client";

import { useQuery } from "@tanstack/react-query";
import { useDebouncedValue } from "@/lib/hooks/use-debounced-value";
import { queryKeys } from "@/lib/query-keys";
import { compareRoutes } from "@/services/api/liquidity";

/** Ways to turn an amount of an asset into USDC, best first. */
export function useRoutes(assetId: string, amount: bigint | undefined) {
  const settled = useDebouncedValue(amount, 500);
  const input = settled ? { assetId, amount: settled.toString() } : undefined;
  return useQuery({ queryKey: queryKeys.routes(input), enabled: !!input, queryFn: () => compareRoutes(input!), staleTime: 25_000, retry: false });
}
