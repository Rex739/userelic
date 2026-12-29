import { apiPost, apiRequest } from "./client";
import type { SigningRequest } from "./transactions";

/** Templar works through a lending account on another network; XOXNO is on Stellar itself. */
export type Lender = "templar" | "xoxno";

export interface LendingMarket {
  provider: Lender;
  /** False while loans cannot be started in this market; its figures are still real. */
  borrowingOpen: boolean;
  marketId: string;
  collateralAssetId: string | null;
  borrowAssetId: string | null;
  borrowAprPct: string | null;
  /** USDC smallest units. */
  availableLiquidity: string | null;
  minBorrow: string | null;
  /** The collateral is sold when its value falls below this many times the debt. */
  liquidationRatio: string | null;
  state: "live" | "unverified" | "disabled";
  /** How each asset moves to and from Stellar. Null when it cannot be moved right now. */
  collateralBridge: BridgeToken | null;
  borrowBridge: BridgeToken | null;
  /** XOXNO only. The most collateral one wallet may have with this lender in all its markets, and the least a loan needs: USD, 7 decimals. */
  maxDepositValue?: string;
  minCollateralValue?: string;
  /** XOXNO only. How much more collateral this market accepts from everyone, in the asset's smallest unit. */
  depositRoom?: string;
}
/** Amounts in the asset's smallest unit. */
export interface BridgeToken { withdrawFee: string; minDeposit: string; minWithdraw: string }
/** Money in the lending account that is in no loan: what an unfinished action left behind. */
export interface IdleFunds { assetId: string; amount: string; decimals: number; value: string | null }
export interface Markets { markets: LendingMarket[] }

export interface LendingPosition {
  provider: Lender;
  marketId: string;
  collateralAssetId: string;
  collateral: { amount: string; decimals: number };
  debtAssetId: string;
  debt: { amount: string; decimals: number };
  /** Null without a fresh price. */
  collateralValue: string | null;
  debtValue: string | null;
  ltvPct: string | null;
}

export interface MessageRequest { kind: "sep53_message"; message: string; description: string }
export interface FlowStep {
  position: number;
  kind: string;
  status: "pending" | "awaiting_signature" | "submitted" | "succeeded" | "failed";
  description: string;
  /** Present while the step waits for the user. `expired` ones must be refreshed before signing. */
  signing?: (SigningRequest | MessageRequest) & { expired?: boolean };
  error?: { code: string; message: string };
  /** A step that prepares a transfer back to Stellar says what it will cost. */
  result?: { bridgeFee?: string; serviceFee?: string; assetId?: string };
}
/** A loan action: ordered steps that the backend runs, pausing for signatures. It survives closing the page. */
export interface LendingFlow {
  id: string;
  provider: Lender;
  type: "account" | "deposit" | "borrow" | "repay" | "withdraw" | "return";
  status: "active" | "succeeded" | "failed";
  currentStep: number;
  steps: FlowStep[];
}
/** Amounts are in the smallest unit of the asset they are about. */
export type LendingAction =
  | { type: "borrow"; marketId: string; borrowAmount: string; collateralAmount?: string; fromAccount?: boolean }
  | { type: "repay" | "withdraw"; marketId: string; amount: string }
  | { type: "return"; assetId: string };

export const getMarkets = () => apiRequest<Markets>("/v1/lending/markets");
export const startFlow = (token: string, address: string, { type, ...input }: LendingAction) =>
  apiPost<LendingFlow>(`/v1/lending/${type}`, { token, body: { address, ...input } });
export const getFlow = (id: string) => apiRequest<LendingFlow>(`/v1/flows/${id}`);
export const refreshFlow = (token: string, id: string) => apiPost<LendingFlow>(`/v1/flows/${id}/refresh`, { token });
export const cancelFlow = (token: string, id: string) => apiPost<LendingFlow>(`/v1/flows/${id}/cancel`, { token });
export const signFlow = (token: string, id: string, body: { signedXdr: string } | { signature: string }) =>
  apiPost<LendingFlow>(`/v1/flows/${id}/sign`, { token, body });
