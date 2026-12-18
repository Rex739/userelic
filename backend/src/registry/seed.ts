import { StrKey } from "@stellar/stellar-sdk";
import type { Config, Network } from "../config.ts";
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

/** Canonical registry id of Circle USDC on mainnet (its SAC). */
export const MAINNET_USDC_ID = "stellar:CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";

/**
 * The seeded USDC id for the configured network: the one way code finds USDC (never by asset code, which another
 * network's leftover row or an unrelated token could share). Undefined on testnet without USDC_TESTNET_CONTRACT.
 */
export function usdcAssetId(config: Pick<Config, "network" | "usdcTestnetContract">): string | undefined {
  if (config.network === "mainnet") return MAINNET_USDC_ID;
  return config.usdcTestnetContract ? `stellar:${config.usdcTestnetContract}` : undefined;
}

export const ETHERFUSE_ISSUER = "GCRYUGD5NVARGXT56XEZI5CIFCQETYHAPQQTHO2O3IQZTHDH4LATMYWC";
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
    contractId: MAINNET_USDC_ID.slice("stellar:".length),
    id: MAINNET_USDC_ID,
  },
  soroban("deJAAA", "CC64WBDGS6QQP22QTTIACYIXT3WF7BBQEYOQPLTP7GTKYY7PZ74QYGSL", 18, "Janus Henderson / Centrifuge (deRWA)", "AAA CLO", true),
  soroban("deJTRSY", "CBI7UCH5KGSVQRO5H4SUCZUTZABCITZLRHQQZTWL2TK4RZ72TAR6IHRV", 18, "Janus Henderson / Centrifuge (deRWA)", "US Treasuries", true),
  classic("USTRY", ETHERFUSE_ISSUER, "Etherfuse", "US Treasuries", true),
  classic("CETES", ETHERFUSE_ISSUER, "Etherfuse", "Mexican government bills", true),
  classic("TESOURO", ETHERFUSE_ISSUER, "Etherfuse", "Brazilian government bonds", false),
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
