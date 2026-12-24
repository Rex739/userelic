"use client";

import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import { ApiError } from "@/services/api/client";
import { getMarkets } from "@/services/api/lending";

/** Loan markets. An answer such as "not on this network" is final, so only connection problems are retried. */
export const useMarkets = () =>
  useQuery({ queryKey: queryKeys.markets, queryFn: getMarkets, staleTime: 60_000, retry: (count, error) => !(error instanceof ApiError) && count < 2 });
