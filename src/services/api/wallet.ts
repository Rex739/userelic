import { apiPost } from "./client";
import type { SigningRequest, SubmitResult } from "./transactions";

export interface Me {
  userId: string;
  /** view_only: a public account shown for demonstration. It is not the user's, so never offer it for deposits. */
  wallet: { id: string; address: string; status: "active" | "activating" | "unfunded" | "view_only" };
  setupFee: { amount: string; decimals: number; status: "none" | "due" | "paid" };
  createdAt: string;
}
export interface UsdcSetup { ready: boolean; signing: SigningRequest[] }
export interface WithdrawInput { assetId: string; amount: string; destination: string; memo?: { type: "text" | "id"; value: string } }

/** Creates the user's one wallet on the first call and returns the same one afterwards. Wallets are never created in the browser. */
export const ensureWallet = (token: string) => apiPost<Me>("/v1/me/wallet", { token });

export const getUsdcSetup = (token: string) => apiPost<UsdcSetup>("/v1/me/wallet/usdc", { token });
export const submitUsdcSetup = (token: string, signedXdr: string) =>
  apiPost<SubmitResult>("/v1/me/wallet/usdc/submit", { token, body: { signedXdr } });

export const buildWithdrawal = async (token: string, input: WithdrawInput) =>
  (await apiPost<{ signing: SigningRequest[] }>("/v1/me/wallet/withdraw", { token, body: input })).signing;
export const submitWithdrawal = (token: string, signedXdr: string) =>
  apiPost<SubmitResult>("/v1/me/wallet/withdraw/submit", { token, body: { signedXdr } });
