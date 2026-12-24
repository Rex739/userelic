"use client";

import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-keys";
import { getNetwork } from "@/services/api/network";

/** Which Stellar network the backend runs on. It cannot change while the app is open. */
export const useNetwork = () => useQuery({ queryKey: queryKeys.network, queryFn: getNetwork, staleTime: Infinity });
