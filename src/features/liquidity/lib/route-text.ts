import type { LiquidityRoute } from "@/services/api/liquidity";

export const routeTitle: Record<LiquidityRoute["kind"], string> = {
  sell: "Sell on an exchange",
  borrow: "Borrow against it",
  redeem: "Redeem with the issuer",
};
export const settlementText: Record<LiquidityRoute["settlement"], string> = {
  instant: "Within seconds",
  minutes: "Within minutes",
  days: "Several days",
};
const reasons: Record<string, string> = {
  route_disabled: "Not offered for this asset.",
  not_configured: "Borrowing is not switched on yet.",
  no_market: "No loan market accepts this asset.",
  market_paused: "The lender is not taking new loans right now.",
  market_full: "The lender does not accept that much more of this asset right now.",
  below_minimum_collateral: "This is worth too little for a loan.",
  nav_unavailable: "This asset has no reliable price right now.",
  no_verified_redemption_api: "Arrange this directly with the issuer.",
  provider_rejected: "No buyer for this amount right now.",
};
export const unavailableText = (reason: string | undefined) => (reason && reasons[reason]) ?? "Not available right now.";
