"use client";

import { usePrivy } from "@privy-io/react-auth";

/** Returns a function that gets a current access token, refreshed by Privy when needed. */
export function useAccessToken() {
  const { getAccessToken } = usePrivy();
  return async () => {
    const token = await getAccessToken();
    if (!token) throw new Error("Your session has expired. Please sign in again.");
    return token;
  };
}
