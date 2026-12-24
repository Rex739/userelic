import { ApiError } from "@/services/api/client";

/** Backend error codes worth explaining in our own words. For every other code the backend's message is shown. */
const messages: Record<string, string> = {
  unauthorized: "Your session has expired. Please sign in again.",
  rate_limited: "Too many requests. Please wait a minute and try again.",
  account_not_found: "Your wallet is still being opened. Please try again shortly.",
  wallet_not_active: "Your wallet is still being opened. Please try again shortly.",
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
  memo_required: "That address needs a memo. Copy it from the exchange or wallet you are sending to.",
};

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return messages[error.code] ?? error.message;
  if (error instanceof TypeError) return "We could not reach the server. Check your connection and try again.";
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}
