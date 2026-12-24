import { apiRequest } from "./client";

/** A transaction built by the backend for the user's wallet to sign. */
export interface SigningRequest { kind: "stellar_tx"; xdr: string; networkPassphrase: string; description: string }
export type TransactionStatus = "submitted" | "succeeded" | "failed";
export interface SubmitResult { transaction: { hash: string; status: TransactionStatus; opCode?: string } }

export interface ActivityItem {
  id: string;
  kind: string;
  hash: string | null;
  status: TransactionStatus;
  createdAt: string;
  trade: { side: "buy" | "sell"; assetId: string; amountIn: string; amountOut: string } | null;
  /** A payment read from the network, in view-only mode. */
  transfer: { code: string; amount: string; decimals: number } | null;
}
export interface ActivityPage { items: ActivityItem[]; nextCursor: string | null }

export const getActivity = (address: string, cursor?: string, limit = 20) =>
  apiRequest<ActivityPage>(`/v1/transactions/${address}?${new URLSearchParams({ limit: String(limit), ...(cursor ? { cursor } : {}) })}`);
