import { apiRequest } from "./client";
import type { IdleFunds, LendingFlow, LendingPosition } from "./lending";
import type { Network } from "./network";

export interface Holding {
  assetId: string;
  code: string;
  /** Null when the balance could not be read; never treat that as zero. */
  amount: string | null;
  decimals: number;
  /** False for assets outside our registry, such as XLM. */
  known: boolean;
}
export interface Portfolio {
  address: string;
  network: Network;
  holdings: Holding[];
  valuation: { items: { assetId: string; value: string | null; valuationStatus: "ok" | "stale" | "unavailable" }[]; valueDecimals: number };
  /** Null when loans could not be read: unknown is not "none". */
  lendingPositions: LendingPosition[] | null;
  /** Loan actions that are not finished, newest first. */
  openFlows: LendingFlow[];
  /** Null when it could not be read. */
  idleFunds: IdleFunds[] | null;
  netWorth: { collateralUsd: string | null; debtUsd: string | null };
}

export const getPortfolio = (address: string) => apiRequest<Portfolio>(`/v1/portfolio/${address}`);
