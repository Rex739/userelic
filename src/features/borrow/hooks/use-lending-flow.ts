"use client";

import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useAccessToken } from "@/features/auth/hooks/use-access-token";
import { useRefreshAccount } from "@/features/wallet/hooks/use-refresh-account";
import { useSignMessage, useSignStellar } from "@/features/wallet/hooks/use-sign-stellar";
import { cancelFlow, getFlow, refreshFlow, signFlow, startFlow, type LendingAction, type LendingFlow } from "@/services/api/lending";
import { runFlow } from "../lib/run-flow";

const POLL_MS = 5000;

export interface FlowRequest {
  /** What to start, or the unfinished action to continue. */
  action: LendingAction | LendingFlow;
  /** The transfer fee shown to the user, in the smallest unit of the asset that comes back. */
  agreedFee: bigint;
}

/** Starts a loan action, or continues an unfinished one, and reports its progress. */
export function useLendingFlow(address: string) {
  const accessToken = useAccessToken();
  const signTransaction = useSignStellar();
  const signMessage = useSignMessage();
  const refresh = useRefreshAccount();
  const [flow, setFlow] = useState<LendingFlow>();
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => { left.current = true; };
  }, []);
  // A pending poll can finish after navigation. Check again before asking the wallet to sign.
  const ensurePresent = () => { if (left.current) throw new Error("Paused. Open My loans to continue."); };

  const run = useMutation({
    mutationFn: async ({ action, agreedFee }: FlowRequest) => runFlow("id" in action ? action : await startFlow(await accessToken(), address, action), {
      read: getFlow,
      refresh: async (id) => refreshFlow(await accessToken(), id),
      signTransaction: (request) => { ensurePresent(); return signTransaction(address, request); },
      signMessage: ({ message }) => { ensurePresent(); return signMessage(address, message); },
      submit: async (id, body) => signFlow(await accessToken(), id, body),
      pause: async () => {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        ensurePresent();
      },
    }, agreedFee, setFlow),
    // Earlier steps may have moved funds even if a later step failed.
    onSettled: refresh,
  });
  const cancel = useMutation({
    mutationFn: async (id: string) => cancelFlow(await accessToken(), id),
    onSuccess: () => { setFlow(undefined); run.reset(); },
    onSettled: refresh,
  });
  return { run, cancel, flow, reset: () => { setFlow(undefined); run.reset(); cancel.reset(); } };
}
