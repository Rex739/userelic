import type { Config } from "../config.ts";
import { AppError } from "../errors.ts";
import { parseJsonRaw } from "../amounts.ts";
import { fetchJson } from "../http.ts";
import type { FetchLike } from "../http.ts";
import type { BorrowOption, BorrowQuoteSource } from "../liquidity/compare.ts";
import type { LendingPositionView, PositionsSource } from "../portfolio/service.ts";
import type { PriceQuote, PriceSource } from "../valuation/service.ts";
import { ETHERFUSE_ISSUER, MAINNET_USDC_ID } from "../registry/seed.ts";
import { sacAddress } from "../stellar/assets.ts";

const PROVIDER = "templar";

/**
 * Templar asset id <-> registry canonical id. Templar names bridged assets the way /markets does
 * (`nep245:<contract>:<tokenId>`); the Intents-prefixed spelling (`nep245:intents.near:nep245:...`) is
 * accepted too. `decimals` are the decimals Templar amounts for that asset are expressed in; they are
 * assumed equal to the registry's (verify against the live /assets when a key exists).
 * Add rows when new assets turn up in /assets.
 *
 * USTRY, CETES and deJTRSY ids (and their decimals: 7, 7, 18) are from Templar's own public sources,
 * github.com/Templar-Protocol/contracts @ 44811bbbe1e7ddd63e5f6118a74f02ce565160d7:
 *  - docs/src/risk-parameters.md, mainnet markets ixlmustry-ixlmusdc.v1.tmplr.near, ixlmcetes-ixlmusdc.v1.tmplr.near
 *    and ixlmdejtrsy-ixlmusdc-1.v1.tmplr.near (collateral token id + decimals columns);
 *  - tools/manager/src/query/assets.rs, AssetAlias USTRY / CETES / DEJTRSY.
 * Both list the Intents-prefixed spelling; the rows below use the /markets spelling (normTemplarId strips the prefix).
 */
interface AssetRow { templarId: string; registryId: string; decimals: number }
export const ASSET_TABLE: AssetRow[] = [
  {
    templarId: "nep245:v2_1.omni.hot.tg:1100_111bzQBB66Lr9d7WU1sDna78SqG5x1ZraFjkpPdiYXjHFRnZJUhuV",
    registryId: "stellar:CC64WBDGS6QQP22QTTIACYIXT3WF7BBQEYOQPLTP7GTKYY7PZ74QYGSL", // deJAAA
    decimals: 18,
  },
  {
    templarId: "nep245:v2_1.omni.hot.tg:1100_111bzQBB65GxAPAVoxqmMcgYo5oS3txhqs1Uh1cgahKQUeTUq1TJu",
    registryId: "stellar:CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75", // Stellar USDC
    decimals: 7,
  },
  {
    templarId: "nep245:v2_1.omni.hot.tg:1100_111bzQBB5yT2A5maKJqJQsuNg7BA6VG4S4ZATpqmKYLwYBsfEfh6e",
    registryId: "stellar:" + sacAddress("USTRY", ETHERFUSE_ISSUER, "mainnet"), // USTRY (classic)
    decimals: 7,
  },
  {
    templarId: "nep245:v2_1.omni.hot.tg:1100_111bzQBB5uBD3Wrr7pthp8XhJsreEcwTVnmjQ1wpbzkvHLEQf3ygS",
    registryId: "stellar:" + sacAddress("CETES", ETHERFUSE_ISSUER, "mainnet"), // CETES (classic)
    decimals: 7,
  },
  {
    templarId: "nep245:v2_1.omni.hot.tg:1100_111bzQBB5y5yhcUCbDKaCx4zNjEHQbwLAdvwucCecVzC5Ub7uNKEb",
    registryId: "stellar:CBI7UCH5KGSVQRO5H4SUCZUTZABCITZLRHQQZTWL2TK4RZ72TAR6IHRV", // deJTRSY (Soroban)
    decimals: 18,
  },
];
/** Templar lends on mainnet only, so its USDC is always the mainnet canonical id. */
export const USDC_REGISTRY_ID = MAINNET_USDC_ID;

export const normTemplarId = (id: string) => (id.startsWith("nep245:intents.near:nep245:") ? id.slice("nep245:intents.near:".length) : id);
export const byTemplar = (id: string) => ASSET_TABLE.find((r) => r.templarId === normTemplarId(id));
const byRegistry = (id: string) => ASSET_TABLE.find((r) => r.registryId === id);

const PRICE_MAX_AGE_SEC = 300;
const BRIDGE_TOKENS_TTL_MS = 5 * 60_000;
const MAX_MARKET_PAGES = 10;
/** Relayer wait (Go duration, relayer.yaml pattern ^[0-9]+(ms|s)$) and a client timeout comfortably above it. */
export const SUBMIT_WAIT = "15s";
export const SUBMIT_TIMEOUT_MS = 30_000;

export type SubmissionOutcome = "pending" | "succeeded" | "reverted" | "failed" | "rejected";
const OUTCOMES: string[] = ["pending", "succeeded", "reverted", "failed", "rejected"];
export interface SubmitResult { id: string; outcome: SubmissionOutcome; txHashes: string[]; detail?: string; rejections?: unknown[] }
export type PrepareKind = "borrow" | "repay" | "collateral_deposit" | "collateral_withdraw";
export interface PreparedTransaction { chain: string; description: string; receiverId?: string; actions?: unknown[] }
export interface PrepareResult { transactions: PreparedTransaction[]; simulation?: Record<string, unknown> }

export interface TemplarMarket {
  marketId: string;
  name?: string;
  status?: string;
  collateralAsset: string;
  borrowAsset: string;
  configuration?: Record<string, unknown>;
  oracle?: { accountId?: string; kind?: string } | null;
  borrowApy?: number | null;
  availableLiquidity?: string | null;
  borrowLiquidity?: { available?: string; maxBorrowLimit?: string | null } | null;
}

/** How the bridge moves one Stellar asset. Amounts are in the asset's base units. */
export type BridgeName = "templar" | "hot";
export interface BridgeToken { via: BridgeName; withdrawFee: string; minDeposit: string; minWithdraw: string }
/** Money in a user's lending account that is not in any market: what an unfinished or failed action left behind. */
export interface IdleFunds { assetId: string; templarAssetId: string; amount: string; decimals: number }

export interface MarketView {
  provider: "templar";
  marketId: string;
  collateralAssetId: string | null; // registry id; null when the collateral is not in the registry table
  borrowAssetId: string | null;
  maintenanceRatio: string;
  liquidationRatio: string;
  borrowAprPct: string | null;
  availableLiquidity: string | null;
  minBorrow: string | null;
  oracle: { accountId: string; kind: string } | null;
}

// ---- exact decimal helpers (no floats) ----

const unexpected = (field: string) =>
  new AppError(502, "provider_unavailable", "templar returned an unexpected response", { provider: PROVIDER, field });

/** Plain decimal string for a finite non-negative JS number, expanding exponent notation. */
export function numToDecimal(n: unknown, field = "number"): string {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) throw unexpected(field);
  const s = String(n);
  const m = /^([0-9]+)(?:\.([0-9]+))?(?:e([+-]?[0-9]+))?$/.exec(s);
  if (!m) throw unexpected(field);
  let digits = m[1]! + (m[2] ?? "");
  let point = m[1]!.length + Number(m[3] ?? 0);
  if (point < 0) { digits = "0".repeat(-point) + digits; point = 0; }
  if (point > digits.length) digits = digits.padEnd(point, "0");
  return trimDecimal(digits.slice(0, point) || "0", digits.slice(point));
}

function trimDecimal(int: string, frac: string): string {
  const i = int.replace(/^0+(?=.)/, "");
  const f = frac.replace(/0+$/, "");
  return f ? `${i}.${f}` : i;
}

/** Multiply a plain decimal by 100 exactly (fraction -> percent). */
function toPercent(dec: string): string {
  const [int = "0", frac = ""] = dec.split(".");
  const f = frac.padEnd(2, "0");
  return trimDecimal(int + f.slice(0, 2), f.slice(2));
}

/** Round a plain decimal half-up to `places` fractional digits, then trim trailing zeros. */
export function roundDecimal(dec: string, places: number): string {
  const [int = "0", frac = ""] = dec.split(".");
  if (frac.length <= places) return trimDecimal(int, frac);
  const scaled = BigInt(int + frac.slice(0, places)) + (frac.charCodeAt(places) >= 53 ? 1n : 0n); // '5'
  const s = scaled.toString().padStart(places + 1, "0");
  return trimDecimal(s.slice(0, s.length - places), s.slice(s.length - places));
}

const RATIO_PLACES = 6;
function ratio(v: unknown, field: string): string {
  if (typeof v !== "string" || !/^[0-9]+(\.[0-9]+)?$/.test(v)) throw unexpected(field);
  return roundDecimal(v, RATIO_PLACES);
}
function rawAmount(v: unknown, field: string): string {
  if (typeof v === "string" && /^[0-9]+$/.test(v)) return v;
  throw unexpected(field);
}

/** Pure projection of a Templar market into the public view (state is added by the route). */
export function toMarketView(m: TemplarMarket): MarketView {
  const cfg = m.configuration ?? {};
  const minimum = (cfg.borrow_range as { minimum?: unknown } | undefined)?.minimum;
  return {
    provider: "templar",
    marketId: m.marketId,
    collateralAssetId: byTemplar(m.collateralAsset)?.registryId ?? null,
    borrowAssetId: byTemplar(m.borrowAsset)?.registryId ?? null,
    maintenanceRatio: ratio(cfg.borrow_mcr_maintenance, "borrow_mcr_maintenance"),
    liquidationRatio: ratio(cfg.borrow_mcr_liquidation, "borrow_mcr_liquidation"),
    borrowAprPct: m.borrowApy == null ? null : toPercent(numToDecimal(m.borrowApy, "borrowApy")),
    availableLiquidity: m.availableLiquidity == null ? null : rawAmount(m.availableLiquidity, "availableLiquidity"),
    minBorrow: minimum == null ? null : rawAmount(minimum, "borrow_range.minimum"),
    oracle: m.oracle?.accountId ? { accountId: String(m.oracle.accountId), kind: String(m.oracle.kind ?? "other") } : null,
  };
}

const asObj = (v: unknown, field: string): Record<string, any> => {
  if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, any>;
  throw unexpected(field);
};

export class TemplarClient implements PriceSource, BorrowQuoteSource {
  config: Config;
  fetch: FetchLike;
  constructor(config: Config, fetchFn: FetchLike) {
    this.config = config;
    this.fetch = fetchFn;
  }

  private async call(method: "GET" | "POST", path: string, o: {
    query?: Record<string, string | string[]>; body?: unknown; headers?: Record<string, string>; onStatus?: (s: number) => void; timeoutMs?: number;
    raw?: boolean;
    public?: boolean; // answers without an API key (all GETs except /relay)
  } = {}): Promise<unknown> {
    const key = this.config.templarApiKey;
    if (!key && !o.public) throw new AppError(503, "provider_not_configured", "templar API key is not configured", { provider: PROVIDER });
    const url = new URL(`${this.config.templarBaseUrl}${path}`);
    for (const [k, v] of Object.entries(o.query ?? {}))
      for (const item of Array.isArray(v) ? v : [v]) url.searchParams.append(k, item);
    const headers: Record<string, string> = { ...(key ? { "x-api-key": key } : {}), ...o.headers };
    const init: RequestInit = { method, headers };
    if (o.body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(o.body);
    }
    return fetchJson(this.fetch, PROVIDER, url.toString(), init, {
      ...(o.onStatus ? { onStatus: o.onStatus } : {}), ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}),
      ...(o.raw ? { parse: parseJsonRaw } : {}),
    });
  }
  private get(path: string, query?: Record<string, string | string[]>) { return this.call("GET", path, { public: true, ...(query ? { query } : {}) }); }
  /** Relayer reads need a key with the `relay:read` scope. */
  private getRelay(path: string, query?: Record<string, string | string[]>) { return this.call("GET", path, query ? { query } : {}); }
  /** Prepare responses carry NEAR call args that get signed: parsed with parseJsonRaw so big numbers replay exactly. */
  private postPrepared(path: string, body: unknown) { return this.call("POST", path, { body, raw: true }); }

  // ---- markets data ----

  /** All active markets (follows pagination). */
  async markets(): Promise<TemplarMarket[]> {
    const out: TemplarMarket[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_MARKET_PAGES; page++) {
      const r = asObj(await this.get("/markets", { limit: "100", ...(cursor ? { cursor } : {}) }), "markets");
      if (!Array.isArray(r.data)) throw unexpected("data");
      for (const m of r.data) {
        const o = asObj(m, "market");
        if (typeof o.marketId !== "string" || typeof o.collateralAsset !== "string" || typeof o.borrowAsset !== "string")
          throw unexpected("market");
        out.push(o as TemplarMarket);
      }
      const next = r.pagination?.nextCursor;
      if (!r.pagination?.hasMore || typeof next !== "string") return out;
      cursor = next;
    }
    return out;
  }

  async market(id: string): Promise<TemplarMarket & Record<string, unknown>> {
    const r = asObj(await this.get(`/markets/${encodeURIComponent(id)}`), "market");
    return asObj(r.data, "data") as TemplarMarket & Record<string, unknown>;
  }

  /** Raw positions response data for a NEAR account id. */
  async positions(accountId: string): Promise<{ borrowPositions: Record<string, any>[]; supplyPositions: Record<string, any>[] } & Record<string, any>> {
    const d = asObj(asObj(await this.get(`/accounts/${encodeURIComponent(accountId)}/positions`), "positions").data, "data");
    if (!Array.isArray(d.borrowPositions)) throw unexpected("borrowPositions");
    return d as never;
  }

  /** PriceSource: registry ids in, registry ids out. Ids outside the table are skipped. */
  async prices(assetIds: string[]): Promise<Map<string, PriceQuote>> {
    const rows = assetIds.map(byRegistry).filter((r): r is AssetRow => r !== undefined);
    const out = new Map<string, PriceQuote>();
    if (!rows.length) return out;
    const r = asObj(await this.get("/prices", { assetIds: rows.map((x) => x.templarId) }), "prices");
    if (!Array.isArray(r.data)) throw unexpected("data");
    for (const p of r.data) {
      const row = typeof p?.assetId === "string" ? byTemplar(p.assetId) : undefined;
      if (!row) continue;
      if (typeof p.timestamp !== "number" || !Number.isFinite(p.timestamp)) throw unexpected("timestamp");
      out.set(row.registryId, {
        usd: numToDecimal(p.price, "price"), source: `templar:${String(p.source ?? "unknown")}`,
        at: new Date(p.timestamp * 1000), maxAgeSec: PRICE_MAX_AGE_SEC,
      });
    }
    return out;
  }

  /**
   * BorrowQuoteSource: active markets whose collateral is `assetId` and whose borrow asset is Stellar USDC.
   * maxBorrow = min(borrowLiquidity.maxBorrowLimit (per-borrow cap; no per-account cap in the API), availableLiquidity). Markets whose liquidity could not be read are skipped.
   */
  async borrowOptions(assetId: string, _amount: bigint): Promise<BorrowOption[]> {
    const out: BorrowOption[] = [];
    for (const m of await this.markets()) {
      if (m.status !== undefined && m.status !== "active") continue;
      if (byTemplar(m.collateralAsset)?.registryId !== assetId) continue;
      if (byTemplar(m.borrowAsset)?.registryId !== USDC_REGISTRY_ID) continue;
      const v = toMarketView(m);
      if (v.availableLiquidity === null) continue;
      const available = BigInt(v.availableLiquidity);
      const cap = m.borrowLiquidity?.maxBorrowLimit;
      const capBig = cap == null ? available : BigInt(rawAmount(cap, "maxBorrowLimit"));
      const maxBorrow = capBig < available ? capBig : available;
      out.push({
        provider: "templar", marketId: m.marketId, maxBorrow, aprPct: v.borrowAprPct ?? "unknown",
        liquidationRatio: v.liquidationRatio, availableLiquidity: available,
      });
    }
    return out;
  }

  // ---- bridge ----

  private bridgeCache?: { at: number; value: Promise<Map<string, BridgeToken>> };
  /**
   * How each of our assets crosses to NEAR, by registry id: Templar's bridge where it lists the asset, HOT's otherwise.
   * An asset Templar does not list must never go to its deposit address: nothing would credit it. Kept for a few
   * minutes; a failed read is not kept.
   */
  bridgeTokens(): Promise<Map<string, BridgeToken>> {
    if (this.bridgeCache && Date.now() - this.bridgeCache.at < BRIDGE_TOKENS_TTL_MS) return this.bridgeCache.value;
    const value = this.readBridgeTokens();
    const entry = { at: Date.now(), value };
    this.bridgeCache = entry;
    value.catch(() => { if (this.bridgeCache === entry) this.bridgeCache = undefined; });
    return value;
  }
  private async readBridgeTokens(): Promise<Map<string, BridgeToken>> {
    const r = asObj(await this.get("/bridge/tokens"), "bridge tokens");
    if (!Array.isArray(r.tokens)) throw unexpected("tokens");
    const out = new Map<string, BridgeToken>();
    for (const t of r.tokens) {
      const m = /^stellar:mainnet:([A-Za-z0-9]{1,12}):(G[A-Z2-7]{55})$/.exec(String(t?.defuseAssetId));
      if (!m) continue;
      out.set(`stellar:${sacAddress(m[1]!, m[2]!, "mainnet")}`, {
        via: "templar", withdrawFee: rawAmount(t.withdrawalFee, "withdrawalFee"), minDeposit: rawAmount(t.minDepositAmount, "minDepositAmount"),
        minWithdraw: rawAmount(t.minWithdrawalAmount, "minWithdrawalAmount"),
      });
    }
    for (const { registryId } of ASSET_TABLE)
      if (!out.has(registryId)) out.set(registryId, { via: "hot", withdrawFee: "0", minDeposit: "1", minWithdraw: "1" });
    return out;
  }

  /** Our assets sitting loose in a lending account. Fails rather than hide a balance that could not be read. */
  async idleFunds(accountId: string): Promise<IdleFunds[]> {
    const r = asObj(await this.get(`/accounts/${encodeURIComponent(accountId)}/balances`,
      { assets: ASSET_TABLE.map((a) => a.templarId), includeNative: "false" }), "balances");
    if (!Array.isArray(r.data)) throw unexpected("data");
    return r.data.flatMap((b: any): IdleFunds[] => {
      const row = typeof b?.assetId === "string" ? byTemplar(b.assetId) : undefined;
      if (!row || b.custody !== "intents") return [];
      if (b.unavailable) throw unexpected("balance");
      const amount = rawAmount(b.balance, "balance");
      return BigInt(amount) > 0n ? [{ assetId: row.registryId, templarAssetId: row.templarId, amount, decimals: row.decimals }] : [];
    });
  }

  async depositAddress(accountId: string): Promise<{ address: string; memo: string }> {
    const r = asObj(await this.get("/bridge/deposit/address", { accountId, chain: "stellar:mainnet", depositMode: "MEMO" }), "deposit");
    if (typeof r.address !== "string" || typeof r.memo !== "string") throw unexpected("address/memo");
    return { address: r.address, memo: r.memo };
  }
  depositStatus(accountId: string): Promise<unknown> {
    return this.get("/bridge/deposit/status", { accountId, chain: "stellar:mainnet" });
  }
  withdrawEstimate(params: { chain: string; token: string; address: string }): Promise<unknown> {
    return this.get("/bridge/withdraw/estimate", params);
  }
  withdrawPrepare(body: object): Promise<unknown> { return this.postPrepared("/bridge/withdraw/prepare", body); }
  withdrawStatus(params: { withdrawalHash: string }): Promise<unknown> { return this.get("/bridge/withdraw/status", params); }

  // ---- lending prepare ----

  async prepare(kind: PrepareKind, body: Record<string, unknown>): Promise<PrepareResult> {
    const paths: Record<PrepareKind, string> = {
      borrow: "/lending/borrow/prepare",
      repay: "/lending/borrow/repay/prepare",
      collateral_deposit: "/lending/borrow/collateral/deposit/prepare",
      collateral_withdraw: "/lending/borrow/collateral/withdraw/prepare",
    };
    const r = asObj(await this.postPrepared(paths[kind], { ...body, authMethod: "universal" }), "prepare");
    if (!Array.isArray(r.transactions)) throw unexpected("transactions");
    return { transactions: r.transactions, ...(r.simulation ? { simulation: r.simulation } : {}) };
  }

  // ---- relayer / universal account ----

  uaConfig(): Promise<unknown> { return this.getRelay("/relay/universal-account/config"); }

  /**
   * Derive the universal-account id for a Stellar key, then ask the relayer whether it exists on chain.
   * (The derive endpoint returns only `account_id`; the account-state read answers 404 for an account that
   * has not been created.)
   */
  async uaDerive(stellarAddress: string): Promise<{ accountId: string; exists: boolean }> {
    const d = asObj(await this.getRelay("/relay/universal-account", { type: "Sep53", key: stellarAddress }), "universal-account");
    if (typeof d.account_id !== "string") throw unexpected("account_id");
    try {
      await this.getRelay(`/relay/accounts/${encodeURIComponent(d.account_id)}/universal-account`);
      return { accountId: d.account_id, exists: true };
    } catch (e) {
      if (e instanceof AppError && e.code === "provider_rejected" && (e.details as { status?: number } | undefined)?.status === 404)
        return { accountId: d.account_id, exists: false };
      throw e;
    }
  }

  async executionParameters(accountId: string, keyId: string): Promise<unknown> {
    return this.getRelay(`/relay/accounts/${encodeURIComponent(accountId)}/universal-account/keys/${encodeURIComponent(keyId)}/execution-parameters`);
  }

  /**
   * Submit a signed payload. The caller owns the Idempotency-Key and must reuse the SAME key for any retry
   * or replay of this request. HTTP 202 (in flight) always maps to outcome "pending".
   */
  async submit(
    req: { kind: "ua_execute" | "ua_create"; payload: string; storageDepositContracts?: string[] },
    idempotencyKey: string,
  ): Promise<SubmitResult> {
    let status = 0;
    const body: Record<string, unknown> = { kind: req.kind, payload: req.payload };
    if (req.storageDepositContracts) body.storage_deposit_contracts = req.storageDepositContracts;
    let r: unknown;
    try {
      r = await this.call("POST", "/relay/submissions", {
        body, query: { wait: SUBMIT_WAIT }, headers: { "idempotency-key": idempotencyKey },
        onStatus: (s) => { status = s; }, timeoutMs: SUBMIT_TIMEOUT_MS,
      });
    } catch (e) {
      // 422 PolicyRejected: the relayer records the submission as "rejected"; surface it as an outcome.
      const d = e instanceof AppError && e.code === "provider_rejected" ? (e.details as { status?: number; body?: any }) : undefined;
      if (d?.status !== 422) throw e;
      const b = d.body && typeof d.body === "object" ? d.body : {};
      return {
        id: typeof b.id === "string" ? b.id : "", outcome: "rejected", txHashes: stepHashes(b.steps),
        ...(typeof b.detail === "string" ? { detail: b.detail } : {}),
        ...(Array.isArray(b.rejections) ? { rejections: b.rejections } : {}),
      };
    }
    return mapSubmission(r, status === 202);
  }

  async submission(id: string): Promise<SubmitResult> {
    return mapSubmission(await this.getRelay(`/relay/submissions/${encodeURIComponent(id)}`), false);
  }
}

function mapSubmission(raw: unknown, accepted: boolean): SubmitResult {
  const r = asObj(raw, "submission");
  if (typeof r.id !== "string" || typeof r.outcome !== "string" || !OUTCOMES.includes(r.outcome)) throw unexpected("outcome");
  return { id: r.id, outcome: accepted ? "pending" : (r.outcome as SubmissionOutcome), txHashes: stepHashes(r.steps) };
}

function stepHashes(steps: unknown): string[] {
  const list: unknown[] = Array.isArray(steps) ? steps : [];
  return list.flatMap((s) => (typeof (s as any)?.transaction_hash === "string" ? [(s as any).transaction_hash as string] : []));
}

/** PositionsSource over Templar: Stellar G... -> universal account -> borrow positions in registry terms. */
export class TemplarPositionsSource implements PositionsSource {
  client: TemplarClient;
  constructor(client: TemplarClient) {
    this.client = client;
  }

  async positions(stellarAddress: string): Promise<LendingPositionView[]> {
    try {
      return await this.load(stellarAddress);
    } catch (e) {
      // Any provider failure is a 502 provider_unavailable; our own 502s/503s pass through unchanged.
      if (e instanceof AppError && (e.code === "provider_unavailable" || e.code === "provider_not_configured")) throw e;
      throw new AppError(502, "provider_unavailable", "templar is unavailable", {
        provider: PROVIDER, ...(e instanceof AppError ? { upstream: { code: e.code, ...(e.details ?? {}) } } : {}),
      }, e);
    }
  }

  async idle(stellarAddress: string): Promise<IdleFunds[]> {
    const ua = await this.client.uaDerive(stellarAddress);
    return ua.exists ? this.client.idleFunds(ua.accountId) : [];
  }

  private async load(stellarAddress: string): Promise<LendingPositionView[]> {
    const ua = await this.client.uaDerive(stellarAddress);
    if (!ua.exists) return [];
    const data = await this.client.positions(ua.accountId);
    const hidden = Array.isArray(data.unavailable) ? data.unavailable : [];
    if (hidden.length)
      throw new AppError(502, "provider_unavailable", "templar could not read every position", { provider: PROVIDER, unavailable: hidden });
    const out: LendingPositionView[] = [];
    const unmapped: unknown[] = [];
    for (const p of data.borrowPositions) {
      const col = typeof p.collateralAssetId === "string" ? byTemplar(p.collateralAssetId) : undefined;
      const debt = typeof p.assetId === "string" ? byTemplar(p.assetId) : undefined;
      if (!col || !debt) {
        unmapped.push({ marketId: p.marketId, collateralAssetId: p.collateralAssetId, assetId: p.assetId });
        continue;
      }
      out.push({
        marketId: String(p.marketId),
        collateralAssetId: col.registryId,
        collateral: { amount: rawAmount(p.collateral, "collateral"), decimals: col.decimals },
        debtAssetId: debt.registryId,
        debt: { amount: rawAmount(p.debt, "debt"), decimals: debt.decimals },
      });
    }
    if (unmapped.length)
      throw new AppError(502, "provider_unavailable", "templar positions use assets outside the registry table", { provider: PROVIDER, unmapped });
    return out;
  }
}
