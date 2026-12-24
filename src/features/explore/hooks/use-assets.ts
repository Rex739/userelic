"use client";

import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import { getAssets } from "@/services/api/assets";

/** Every asset we know, USDC included. The list only changes when the backend is deployed. */
export const useAssets = () => useQuery({ queryKey: queryKeys.assets, queryFn: getAssets, staleTime: 5 * 60_000 });
