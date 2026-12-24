"use client";

import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useRefreshAccount } from "@/features/wallet/hooks/use-refresh-account";
import { useSignStellar } from "@/features/wallet/hooks/use-sign-stellar";
import { buildSwap, getQuote, submitSwap, type QuoteInput } from "@/services/api/swap";
import { executeTrade, type Agreed, type TradeStage } from "../lib/execute-trade";

/** Buys or sells within the limits the user agreed to; resolves to the swap's transaction hash. */
export function useTrade(address: string) {
  const sign = useSignStellar();
  const refresh = useRefreshAccount();
  const [stage, setStage] = useState<TradeStage>("pricing");
  const trade = useMutation({
    mutationFn: ({ input, agreed }: { input: QuoteInput; agreed: Agreed }) => executeTrade({
      quote: () => getQuote(input),
      build: (quoteId) => buildSwap(quoteId, address),
      sign: (request) => sign(address, request),
      submit: (quoteId, signedXdr) => submitSwap(quoteId, address, signedXdr),
    }, agreed, setStage),
    onSettled: refresh,
  });
  return { trade, stage };
}
