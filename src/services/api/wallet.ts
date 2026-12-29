import { apiPost } from "./client";
import type { SigningRequest, SubmitResult } from "./transactions";

export interface Me {
  userId: string;
  /** unfunded: waiting for the user's first deposit of XLM. view_only: a public account shown for demonstration. It is not the user's, so never offer it for deposits. */
  wallet: { id: string; address: string; status: "active" | "activating" | "unfunded" | "view_only" };
  setupFee: { amount: string; decimals: number; status: "none" | "due" | "paid" };
  createdAt: string;
}
/** What a wallet still needs before it can buy. Amounts are XLM or USDC in base units with 7 decimals. */
export interface WalletSetup {
  usdcReady: boolean;
  xlmBalance: string;
  /** XLM that stays in the wallet for network costs. */
  keep: string;
  /** XLM to deposit first; "0" when there is enough. */
  missing: string;
  /** Spare XLM that can become USDC. */
  convert: string;
  /** USDC for `convert`, expected and at least. Null when there is no fair price right now. */
  receive: string | null;
  minReceive: string | null;
  signing: SigningRequest[];
}
export interface WithdrawInput { assetId: string; amount: string; destination: string; memo?: { type: "text" | "id"; value: string } }

/** Creates the user's one wallet on the first call and returns the same one afterwards. Wallets are never created in the browser. */
export const ensureWallet = (token: string) => apiPost<Me>("/v1/me/wallet", { token });

export const getWalletSetup = (token: string) => apiPost<WalletSetup>("/v1/me/wallet/setup", { token });
export const submitWalletSetup = (token: string, signedXdr: string) =>
  apiPost<SubmitResult>("/v1/me/wallet/setup/submit", { token, body: { signedXdr } });

export const buildUsdcSetup = (token: string) =>
  apiPost<{ ready: boolean; signing: SigningRequest[] }>("/v1/me/wallet/usdc", { token });
export const submitUsdcSetup = (token: string, signedXdr: string) =>
  apiPost<SubmitResult>("/v1/me/wallet/usdc/submit", { token, body: { signedXdr } });

export const buildWithdrawal = async (token: string, input: WithdrawInput) =>
  (await apiPost<{ signing: SigningRequest[] }>("/v1/me/wallet/withdraw", { token, body: input })).signing;
export const submitWithdrawal = (token: string, signedXdr: string) =>
  apiPost<SubmitResult>("/v1/me/wallet/withdraw/submit", { token, body: { signedXdr } });
