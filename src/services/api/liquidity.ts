import { apiPost } from "./client";

export interface LiquidityRoute {
  kind: "sell" | "borrow" | "redeem";
  provider: string;
  available: boolean;
  unavailableReason?: string;
  usdcOut: string;
  costUsdc: string;
  settlement: "instant" | "minutes" | "days";
  risk: "low" | "medium" | "high";
}
export interface LiquidityInput { assetId: string; amount: string }

export const compareRoutes = async (input: LiquidityInput) =>
  (await apiPost<{ routes: LiquidityRoute[] }>("/v1/liquidity/compare", { body: input })).routes;
