import { StrKey } from "@stellar/stellar-sdk";
import type { Network } from "../config.ts";
import type { RouteName, RouteState } from "../db/schema.ts";
import { sacAddress } from "../stellar/assets.ts";

export type { RouteName, RouteState };
export const ROUTE_NAMES: RouteName[] = ["buy", "sell", "borrow_templar", "borrow_blend", "redeem"];

export interface SeedAsset {
  id: string;
  code: string;
  issuer: string | null;
  contractId: string;
  decimals: number;
  kind: "classic" | "soroban";
  provider: string;
  exposure: string;
  notes: string;
  capabilities: Record<RouteName, RouteState>;
}

const caps = (borrowTemplar: boolean): Record<RouteName, RouteState> => ({
  buy: "unverified",
  sell: "unverified",
  borrow_templar: borrowTemplar ? "unverified" : "disabled",
  borrow_blend: "disabled",
  redeem: "unverified",
});

const ANCHOR_ISSUER = "GCRYUGD5NVARGXT56XEZI5CIFCQETYHAPQQTHO2O3IQZTHDH4LATMYWC";
const USDC_ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

const soroban = (code: string, contractId: string, decimals: number, provider: string, exposure: string, borrow: boolean): SeedAsset => ({
  id: `stellar:${contractId}`, code, issuer: null, contractId, decimals, kind: "soroban",
  provider, exposure, notes: "", capabilities: caps(borrow),
});

const classic = (code: string, issuer: string, provider: string, exposure: string, borrow: boolean): SeedAsset => {
  const contractId = sacAddress(code, issuer, "mainnet");
  return { id: `stellar:${contractId}`, code, issuer, contractId, decimals: 7, kind: "classic",
    provider, exposure, notes: "", capabilities: caps(borrow) };
};

export const SEED_ASSETS: SeedAsset[] = [
  {
    ...classic("USDC", USDC_ISSUER, "Circle", "USD stablecoin", false),
    contractId: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
    id: "stellar:CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
  },
  soroban("deJAAA", "CC64WBDGS6QQP22QTTIACYIXT3WF7BBQEYOQPLTP7GTKYY7PZ74QYGSL", 18, "Janus Henderson / Centrifuge (deRWA)", "AAA CLO", true),
  soroban("deJTRSY", "CBI7UCH5KGSVQRO5H4SUCZUTZABCITZLRHQQZTWL2TK4RZ72TAR6IHRV", 18, "Janus Henderson / Centrifuge (deRWA)", "US Treasuries", true),
  classic("USTRY", ANCHOR_ISSUER, "Etherfuse", "US Treasuries", true),
  classic("CETES", ANCHOR_ISSUER, "Etherfuse", "Mexican government bills", true),
  classic("TESOURO", ANCHOR_ISSUER, "Etherfuse", "Brazilian government bonds", false),
];

export function seedFor(network: Network, usdcTestnetContract?: string): SeedAsset[] {
  if (network === "mainnet") return SEED_ASSETS;
  if (!usdcTestnetContract || !StrKey.isValidContract(usdcTestnetContract))
    throw new Error("USDC_TESTNET_CONTRACT (valid C... contract id of the Circle testnet USDC SAC) is required when NETWORK=testnet");
  return [{
    ...soroban("USDC", usdcTestnetContract, 7, "Circle", "USD stablecoin", false),
    issuer: null,
  }];
}
