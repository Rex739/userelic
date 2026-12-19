import { StrKey } from "@stellar/stellar-sdk";

export type Network = "mainnet" | "testnet";

export interface Config {
  network: Network;
  port: number;
  databaseUrl: string;
  rpcUrl: string;
  horizonUrl: string;
  soroswapApiKey?: string;
  templarApiKey?: string;
  templarBaseUrl: string;
  soroswapBaseUrl: string;
  /** NEAR RPC used only for a recent block hash (universal-account creation). Templar runs on NEAR mainnet. */
  nearRpcUrl: string;
  /** Blend v2 pool contract ids to inspect for RWA collateral (discovery only). Empty = Blend not configured. */
  blendPools: string[];
  /** Trust X-Forwarded-For (Fastify trustProxy) so per-IP rate limits see the client behind a reverse proxy. Default off. */
  trustProxy: boolean;
  /** Browser origins allowed by CORS (CORS_ORIGINS). ["*"] = any: the API is public and uses no cookies. [] = none. */
  corsOrigins: string[];
  /** Postgres pool size (DB_POOL_MAX, default 20). Flow advance/sign hold one connection for their whole locked step. */
  dbPoolMax: number;
  /** Contract id of the Circle testnet USDC SAC (USDC_TESTNET_CONTRACT); required when NETWORK=testnet. */
  usdcTestnetContract?: string;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const DEFAULTS = {
  mainnet: { rpc: "https://mainnet.sorobanrpc.com", horizon: "https://horizon.stellar.org" },
  testnet: { rpc: "https://soroban-testnet.stellar.org", horizon: "https://horizon-testnet.stellar.org" },
} as const;

function parseBlendPools(raw: string | undefined): string[] {
  const ids = (raw ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  for (const id of ids)
    if (!StrKey.isValidContract(id)) throw new ConfigError(`BLEND_POOLS entry is not a contract address: ${id}`);
  return [...new Set(ids)];
}

function parseCorsOrigins(raw: string | undefined): string[] {
  if (raw === undefined) return ["*"];
  const list = raw.split(",").map((x) => x.trim()).filter(Boolean);
  for (const o of list) {
    if (o === "*") continue;
    let origin: string | undefined;
    try { origin = new URL(o).origin; } catch { /* reported below */ }
    if (origin !== o) throw new ConfigError(`CORS_ORIGINS entry is not an origin like https://app.example.com: ${o}`);
  }
  return [...new Set(list)];
}

export function loadConfig(env: Record<string, string | undefined>): Config {
  const network = env.NETWORK;
  if (network !== "mainnet" && network !== "testnet")
    throw new ConfigError('NETWORK must be "mainnet" or "testnet"');
  if (!env.DATABASE_URL) throw new ConfigError("DATABASE_URL is required");
  const port = env.PORT ? Number(env.PORT) : 8080;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new ConfigError("PORT is invalid");
  const dbPoolMax = env.DB_POOL_MAX ? Number(env.DB_POOL_MAX) : 20;
  if (!Number.isInteger(dbPoolMax) || dbPoolMax < 1 || dbPoolMax > 1000) throw new ConfigError("DB_POOL_MAX is invalid");
  const d = DEFAULTS[network];
  return {
    network,
    port,
    databaseUrl: env.DATABASE_URL,
    rpcUrl: env.SOROBAN_RPC_URL || d.rpc,
    horizonUrl: env.HORIZON_URL || d.horizon,
    soroswapApiKey: env.SOROSWAP_API_KEY || undefined,
    templarApiKey: env.TEMPLAR_API_KEY || undefined,
    templarBaseUrl: env.TEMPLAR_BASE_URL || "https://api.templarfi.org/v1",
    soroswapBaseUrl: env.SOROSWAP_BASE_URL || "https://api.soroswap.finance",
    nearRpcUrl: env.NEAR_RPC_URL || "https://rpc.mainnet.near.org",
    blendPools: parseBlendPools(env.BLEND_POOLS),
    trustProxy: /^(1|true)$/i.test(env.TRUST_PROXY ?? ""),
    corsOrigins: parseCorsOrigins(env.CORS_ORIGINS),
    dbPoolMax,
    usdcTestnetContract: env.USDC_TESTNET_CONTRACT || undefined,
  };
}
