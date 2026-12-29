import { ApiError } from "@/services/api/client";

/** Backend error codes worth explaining in our own words. For every other code the backend's message is shown. */
const messages: Record<string, string> = {
  unauthorized: "Your session has expired. Please sign in again.",
  rate_limited: "Too many requests. Please wait a minute and try again.",
  account_not_found: "Your wallet is not open yet. Make your first deposit on the Wallet page.",
  wallet_not_active: "Your wallet is not open yet. Make your first deposit on the Wallet page.",
  setup_fee_pending: "Your wallet setup fee is being confirmed. Please try again in a few seconds.",
  quote_expired: "That price has expired. Please try again.",
  issuer_authorization_required: "The issuer must approve your wallet before it can hold this asset.",
  provider_not_configured: "This feature is not switched on yet.",
  network_unsupported: "This feature is not available on the test network.",
  provider_unavailable: "A service we rely on is not responding. Please try again shortly.",
  provider_rejected: "No price is available for this amount right now. Try a different amount.",
  destination_not_found: "That address does not exist on the Stellar network. Check it and try again.",
  destination_cannot_receive: "That address has not enabled this asset, so it cannot receive it.",
  view_only: "This is a view-only demo, so money cannot be moved.",
  ltv_above_policy: "That is more than you can safely borrow against this collateral. Borrow less or add collateral.",
  nav_unavailable: "There is no current price for this collateral, so we cannot lend against it right now.",
  deposit_limit: "That is more collateral than one wallet may have with this lender. Use less.",
  market_full: "This market does not accept that much more collateral right now. Use less, or try again later.",
  market_paused: "This market is not taking new loans right now.",
  below_minimum_collateral: "That is too little collateral for a loan. Add more.",
  insufficient_liquidity: "There is not enough USDC left to lend for that amount. Borrow less, or try again later.",
  insufficient_collateral: "Your collateral does not cover that. Borrow less, or repay part of the loan first.",
  price_unavailable: "The lender has no current price for this asset. Please try again later.",
  insufficient_xlm: "Your wallet needs more XLM for the network fee. Send some to the address on the Wallet page.",
  usdc_not_ready: "Turn on USDC on the Wallet page before buying it.",
  purchase_unavailable: "This cannot be bought right now. Please try again later.",
  flow_in_progress: "Finish or cancel your current loan action first.",
  cannot_cancel: "This step is already being processed, so it can no longer be cancelled.",
  not_your_wallet: "This wallet belongs to another account. Please sign in again.",
  memo_required: "That address needs a memo. Copy it from the exchange or wallet you are sending to.",
};

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return messages[error.code] ?? error.message;
  if (error instanceof TypeError) return "We could not reach the server. Check your connection and try again.";
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}
