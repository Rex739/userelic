"use client";

import { useQuery } from "@tanstack/react-query";
import { useDebouncedValue } from "@/lib/hooks/use-debounced-value";
import { queryKeys } from "@/lib/query-keys";
import { getQuote, type Side } from "@/services/api/swap";

const REFRESH_MS = 25_000; // quotes expire after 30 seconds

/** A live price for the amount being typed. `isCurrent` is false until the price matches the latest input. */
export function useQuote({ assetId, side, amount }: { assetId: string; side: Side; amount: bigint | undefined }) {
  const settled = useDebouncedValue(amount, 400);
  const input = settled ? { assetId, side, amount: settled.toString() } : undefined;
  const query = useQuery({
    queryKey: queryKeys.quote(input),
    enabled: !!input,
    queryFn: () => getQuote(input!),
    refetchInterval: REFRESH_MS,
    staleTime: REFRESH_MS,
    gcTime: 0,
    retry: false,
  });
  return { ...query, isCurrent: settled === amount && !!query.data };
}
