import { apiRequest } from "@/services/api/client";
import type { Portfolio, Transactions, ViewOnlyAccount } from "../types/api";
import { isViewOnlyAccount } from "../utils/view-only";

export async function getViewOnlyAccount(token: string, signal?: AbortSignal) {
  const account = await apiRequest<ViewOnlyAccount>("v1/me", { headers: { Authorization: `Bearer ${token}` }, signal });
  if (!isViewOnlyAccount(account)) {
    throw new Error("The backend is not configured for view-only mode.");
  }
  return account;
}
export function getPortfolio(address: string, signal?: AbortSignal) {
  return apiRequest<Portfolio>(`v1/portfolio/${encodeURIComponent(address)}`, { signal });
}
export function getTransactions(address: string, signal?: AbortSignal) {
  return apiRequest<Transactions>(`v1/transactions/${encodeURIComponent(address)}?limit=5`, { signal });
}
