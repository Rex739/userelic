export interface ViewOnlyAccount {
  userId: string;
  wallet: { address: string; status: string };
}

export interface Holding {
  assetId: string;
  code: string;
  amount: string | null;
  decimals: number;
  known: boolean;
  balanceStatus: "ok" | "unavailable";
}

export interface ValuationItem {
  assetId: string;
  value: string | null;
  valuationStatus: "ok" | "stale" | "unavailable";
}

export interface Portfolio {
  address: string;
  network: string;
  holdings: Holding[];
  valuation: { items: ValuationItem[]; totalUsd: string; valueDecimals: number; excludedFromTotal: string[] };
  netWorth: { walletUsd: string; collateralUsd: string | null; debtUsd: string | null; netUsd: string | null; complete: boolean; valueDecimals: number };
  positionsStatus: "ok" | "unavailable" | "not_configured" | "unsupported_network";
}

export interface Transaction {
  id: string;
  kind: string;
  status: string;
  createdAt: string;
  transfer: { code: string; amount: string; decimals: number } | null;
}
export interface Transactions { items: Transaction[]; nextCursor: string | null }
