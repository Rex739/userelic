import { apiRequest } from "./client";

export type RouteState = "live" | "unverified" | "disabled";
export interface Asset {
  id: string;
  code: string;
  issuer: string | null;
  contractId: string;
  decimals: number;
  provider: string;
  exposure: string;
  notes: string;
  routes: Record<"buy" | "sell" | "borrow_templar" | "borrow_blend" | "redeem", { state: RouteState }>;
}

export const getAssets = async () => (await apiRequest<{ assets: Asset[] }>("/v1/assets")).assets;
