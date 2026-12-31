"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useWallet } from "@/features/wallet/hooks/use-wallet";
import { queryKeys } from "@/lib/query-keys";
import { getActivity } from "@/services/api/transactions";

/** The signed-in user's transactions, newest first, a page at a time. */
export function useActivity(pageSize = 20) {
  const wallet = useWallet();
  const address = wallet.data?.wallet.address;
  const query = useInfiniteQuery({
    // Overview and Activity request different page sizes. Each size needs its own cursor history.
    queryKey: [...queryKeys.activity(address), pageSize],
    enabled: !!address,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => getActivity(address!, pageParam, pageSize),
    // Let the user retry a failed page while keeping the transactions already loaded.
    retry: false,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    select: (data) => data.pages.flatMap((page) => page.items),
  });
  return {
    data: query.data,
    error: wallet.error ?? query.error,
    refetch: () => (wallet.error ? wallet.refetch() : query.refetch()),
    hasMore: query.hasNextPage,
    moreFailed: query.isFetchNextPageError,
    loadMore: () => void query.fetchNextPage(),
    loadingMore: query.isFetchingNextPage,
  };
}
