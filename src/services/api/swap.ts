import { apiPost } from "./client";
import type { SigningRequest, SubmitResult } from "./transactions";

export type Side = "buy" | "sell";
export interface QuoteInput { assetId: string; side: Side; amount: string }
export interface Quote {
  quoteId: string;
  side: Side;
  amountIn: string;
  amountOut: string;
  minOut: string;
  decimalsIn: number;
  decimalsOut: number;
  priceImpactPct: string;
  risk: { level: "low" | "medium" | "high"; reasons: string[] };
  expiresAt: string;
}
export interface SwapBuild {
  signing: SigningRequest[];
  /** Without "swap" this is preparation (trustline, setup fee): submit it, then quote and build again. */
  steps: ("change_trust" | "setup_fee" | "swap")[];
  setupFee?: { amount: string; decimals: number };
}

export const getQuote = (input: QuoteInput) => apiPost<Quote>("/v1/swap/quote", { body: input });
export const buildSwap = (quoteId: string, address: string) => apiPost<SwapBuild>("/v1/swap/build", { body: { quoteId, address } });
export const submitSwap = (quoteId: string, address: string, signedXdr: string) =>
  apiPost<SubmitResult>("/v1/swap/submit", { body: { quoteId, address, signedXdr } });
