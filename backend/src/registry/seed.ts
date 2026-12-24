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
  notes: string; // legal and redemption notes, from the issuer's own stellar.toml and on-chain flags
  minBuy?: string; // issuer minimum in base units, only when documented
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
/** Circle's USDC issuer on testnet; a USDC_TESTNET_CONTRACT derived from it is a classic asset that needs a trustline. */
export const TESTNET_USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const USDC_ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

const soroban = (code: string, contractId: string, decimals: number, provider: string, exposure: string, borrow: boolean, notes = ""): SeedAsset => ({
  id: `stellar:${contractId}`, code, issuer: null, contractId, decimals, kind: "soroban",
  provider, exposure, notes, capabilities: caps(borrow),
});

const classic = (code: string, issuer: string, provider: string, exposure: string, borrow: boolean, notes = ""): SeedAsset => {
  const contractId = sacAddress(code, issuer, "mainnet");
  return { id: `stellar:${contractId}`, code, issuer, contractId, decimals: 7, kind: "classic",
    provider, exposure, notes, capabilities: caps(borrow) };
};

/** No exchange on Stellar trades it (checked 2026-12-22 on every Soroswap venue): shown, never offered. */
const untradable = (a: SeedAsset): SeedAsset => ({ ...a, capabilities: { ...a.capabilities, buy: "disabled", sell: "disabled" } });

const CLAWBACK = "The issuer can freeze or claw back balances.";
const DERWA = "Templar cannot accept new deposits of this token from Stellar through this API.";

/*
 * Anyone can issue a token with a well-known code: mainnet has many fake USDY and WisdomTree issuers. Every issuer
 * below was checked both ways on 2026-12-18: the issuer account's home_domain is the company's own domain, and that
 * domain's stellar.toml lists the issuer. JQQQ is deliberately absent: the only classic JQQQ with holders is issued
 * by an unrelated party, and no official contract id for the Janus Henderson fund has been found yet.
 */
export const SEED_ASSETS: SeedAsset[] = [
  {
    ...classic("USDC", USDC_ISSUER, "Circle", "USD stablecoin", false),
    contractId: MAINNET_USDC_ID.slice("stellar:".length),
    id: MAINNET_USDC_ID,
  },
  soroban("deJAAA", "CC64WBDGS6QQP22QTTIACYIXT3WF7BBQEYOQPLTP7GTKYY7PZ74QYGSL", 18, "Janus Henderson / Centrifuge (deRWA)", "AAA CLO", true, DERWA),
  soroban("deJTRSY", "CBI7UCH5KGSVQRO5H4SUCZUTZABCITZLRHQQZTWL2TK4RZ72TAR6IHRV", 18, "Janus Henderson / Centrifuge (deRWA)", "US Treasuries", true, DERWA),
  classic("USTRY", ETHERFUSE_ISSUER, "Etherfuse", "US Treasuries", true, CLAWBACK),
  classic("CETES", ETHERFUSE_ISSUER, "Etherfuse", "Mexican government bills", true, CLAWBACK),
  classic("TESOURO", ETHERFUSE_ISSUER, "Etherfuse", "Brazilian government bonds", false, CLAWBACK),
  classic("USDY", "GAJMPX5NBOG6TQFPQGRABJEEB2YE7RFRLUKJDZAZGAD5GFX4J7TADAZ6", "Ondo Finance", "US yield-bearing bank deposits", false,
    `Redeemable through an Ondo Finance account at https://app.ondo.finance/assets/usdy. ${CLAWBACK}`),
  untradable(classic("WTGX", "GDMBNMFJ3TRFLASJ6UGETFME3PJPNKPU24C7KFDBEBPQFG2CI6UC3JG6", "WisdomTree", "US government money market fund", false,
    `The issuer must approve each wallet before it can hold this token; requires a WisdomTree Prime account. ${CLAWBACK}`)),
];

export function seedFor(network: Network, usdcTestnetContract?: string): SeedAsset[] {
  if (network === "mainnet") return SEED_ASSETS;
  if (!usdcTestnetContract || !StrKey.isValidContract(usdcTestnetContract))
    throw new Error("USDC_TESTNET_CONTRACT (valid C... contract id of the Circle testnet USDC SAC) is required when NETWORK=testnet");
  if (usdcTestnetContract === sacAddress("USDC", TESTNET_USDC_ISSUER, "testnet"))
    return [{
      ...classic("USDC", TESTNET_USDC_ISSUER, "Circle", "USD stablecoin", false),
      id: `stellar:${usdcTestnetContract}`, contractId: usdcTestnetContract,
    }];
  return [{
    ...soroban("USDC", usdcTestnetContract, 7, "Circle", "USD stablecoin", false),
    issuer: null,
  }];
}
