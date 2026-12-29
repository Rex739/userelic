import { apiPost, apiRequest } from "./client";

export type PurchaseCode = "USDC" | "XLM";
export interface Purchases {
  /** Null when this server does not offer card and bank payments. */
  provider: "moonpay" | null;
  /** `min` is in the asset's smallest unit. */
  options: { code: PurchaseCode; min: string; decimals: number }[];
}

export const getPurchases = () => apiRequest<Purchases>("/v1/purchases");
/** The provider's payment page for the user's wallet. Open it right away: it only works from the address that asked for it. */
export const startPurchase = async (token: string, code: PurchaseCode) => (await apiPost<{ url: string }>("/v1/me/purchase", { token, body: { code } })).url;
