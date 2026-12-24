import { apiRequest } from "./client";

export interface LendingMarket {
  provider: string;
  marketId: string;
  collateralAssetId: string | null;
  borrowAprPct?: string | null;
  /** USDC smallest units. */
  availableLiquidity?: string | null;
  maintenanceRatio?: string;
  state: "live" | "unverified" | "disabled";
}

export const getMarkets = async () => (await apiRequest<{ markets: LendingMarket[] }>("/v1/lending/markets")).markets;
