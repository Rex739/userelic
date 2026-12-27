import { StrKey } from "@stellar/stellar-sdk";
import { toUnits } from "./amounts.ts";

export type Network = "mainnet" | "testnet";

export interface Config {
  network: Network;
  port: number;
  /** Interface to listen on (HOST, default all). Use 127.0.0.1 behind a reverse proxy on the same machine. */
  host: string;
  databaseUrl: string;
  rpcUrl: string;
  horizonUrl: string;
  soroswapApiKey?: string;
  templarApiKey?: string;
  templarBaseUrl: string;
  soroswapBaseUrl: string;
  /** NEAR RPC: a recent block hash (universal-account creation) and reads that follow HOT withdrawals. Templar runs on NEAR mainnet. */
  nearRpcUrl: string;
  /** Blend v2 pool contract ids to inspect for RWA collateral (discovery only). Empty = Blend not configured. */
  blendPools: string[];
  /** Trust X-Forwarded-For (Fastify trustProxy) so per-IP rate limits see the client behind a reverse proxy. Default off. */
  trustProxy: boolean;
  /** Browser origins allowed by CORS (CORS_ORIGINS). ["*"] = any: the API is public and uses no cookies. [] = none. */
  corsOrigins: string[];
  /** Postgres pool size (DB_POOL_MAX, default 20). Flow advance/sign hold one connection for their whole locked step. */
  dbPoolMax: number;
  /** Privy app id and secret (both or neither): login tokens and user-owned wallet creation. */
  privyAppId?: string;
  privyAppSecret?: string;
  /** Secret key of the platform account that opens new users' Stellar accounts. Unset = accounts are not funded. */
  funderSecretKey?: string;
  /** Starting balance per new account, in stroops (ACCOUNT_FUNDING_XLM, default 2.5 XLM). */
  accountFundingStroops: bigint;
  /** Most accounts funded in any 24 hours (ACCOUNT_FUNDING_DAILY_LIMIT, default 50): caps the cost of fake sign-ups. */
  accountFundingDailyLimit: number;
  /** Platform account (G..., with a USDC trustline) that receives the one-off wallet setup fee. Unset = no fee. */
  setupFeeAddress?: string;
  /** Setup fee in USDC base units (SETUP_FEE_USDC, default 0.30), charged before a platform-funded user's first buy. */
  setupFeeUnits: bigint;
  /** Contract id of the Circle testnet USDC SAC (USDC_TESTNET_CONTRACT); required when NETWORK=testnet. */
  usdcTestnetContract?: string;
  /** Account (G...) every signed-in user sees, with everything that moves money refused (VIEW_ONLY_ADDRESS). Unset = normal. */
  viewOnlyAddress?: string;
  /** MoonPay keys (both or neither): buying XLM and USDC by card or bank. The secret is server-only. */
  moonpay?: { publishable: string; secret: string };
  /** Most collateral one wallet may put in XOXNO through us, USD with 7 decimals. 0 stops new deposits and loans. */
  xoxnoMaxDeposit: bigint;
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
  if (!env.PRIVY_APP_ID !== !env.PRIVY_APP_SECRET)
    throw new ConfigError("PRIVY_APP_ID and PRIVY_APP_SECRET must be set together");
  if (env.FUNDER_SECRET_KEY && !StrKey.isValidEd25519SecretSeed(env.FUNDER_SECRET_KEY))
    throw new ConfigError("FUNDER_SECRET_KEY is not a Stellar secret key (S...)"); // never echo the value
  const fundingXlm = env.ACCOUNT_FUNDING_XLM || "2.5";
  if (!/^\d{1,2}(\.\d{1,7})?$/.test(fundingXlm) || Number(fundingXlm) < 1 || Number(fundingXlm) > 10)
    throw new ConfigError("ACCOUNT_FUNDING_XLM must be between 1 and 10");
  const fundingLimit = Number(env.ACCOUNT_FUNDING_DAILY_LIMIT || 50);
  if (!Number.isInteger(fundingLimit) || fundingLimit < 0) throw new ConfigError("ACCOUNT_FUNDING_DAILY_LIMIT is invalid");
  if (env.SETUP_FEE_ADDRESS && !StrKey.isValidEd25519PublicKey(env.SETUP_FEE_ADDRESS))
    throw new ConfigError("SETUP_FEE_ADDRESS is not a Stellar account (G...)");
  if (env.VIEW_ONLY_ADDRESS && !StrKey.isValidEd25519PublicKey(env.VIEW_ONLY_ADDRESS))
    throw new ConfigError("VIEW_ONLY_ADDRESS is not a Stellar account (G...)");
  const setupFee = env.SETUP_FEE_USDC || "0.30";
  if (!/^\d(\.\d{1,7})?$/.test(setupFee) || Number(setupFee) > 5) throw new ConfigError("SETUP_FEE_USDC must be between 0 and 5");
  const xoxnoLimit = env.XOXNO_MAX_DEPOSIT_USD || "500";
  if (!/^\d{1,6}$/.test(xoxnoLimit)) throw new ConfigError("XOXNO_MAX_DEPOSIT_USD must be a whole number of dollars (0 to 999999)");
  const [publishable, secret] = [env.MOONPAY_PUBLISHABLE_KEY, env.MOONPAY_SECRET_KEY];
  // Test keys take no real money and live keys do, so each belongs to one network. Never echo the values.
  const mode = network === "mainnet" ? "live" : "test";
  if ((publishable || secret) && !(publishable?.startsWith(`pk_${mode}_`) && secret?.startsWith(`sk_${mode}_`)))
    throw new ConfigError(`MOONPAY_PUBLISHABLE_KEY and MOONPAY_SECRET_KEY must be set together, and be ${mode} keys on ${network}`);
  const d = DEFAULTS[network];
  return {
    network,
    port,
    host: env.HOST || "0.0.0.0",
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
    privyAppId: env.PRIVY_APP_ID || undefined,
    privyAppSecret: env.PRIVY_APP_SECRET || undefined,
    funderSecretKey: env.FUNDER_SECRET_KEY || undefined,
    accountFundingStroops: toUnits(fundingXlm, 7),
    accountFundingDailyLimit: fundingLimit,
    setupFeeAddress: env.SETUP_FEE_ADDRESS || undefined,
    setupFeeUnits: toUnits(setupFee, 7),
    usdcTestnetContract: env.USDC_TESTNET_CONTRACT || undefined,
    viewOnlyAddress: env.VIEW_ONLY_ADDRESS || undefined,
    ...(publishable && secret ? { moonpay: { publishable, secret } } : {}),
    xoxnoMaxDeposit: toUnits(xoxnoLimit, 7),
  };
}
