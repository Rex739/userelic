"use client";

import { usePrivy } from "@privy-io/react-auth";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

/** Ends the Privy session and our cookie, and forgets everything loaded for this user. */
export function useSignOut() {
  const { logout } = usePrivy();
  const client = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/auth/session", { method: "DELETE" });
      if (!response.ok) throw new Error("We could not sign you out. Please try again.");
      await logout();
    },
    onSuccess: () => {
      client.clear();
      router.replace("/login");
    },
  });
}
