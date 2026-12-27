import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  Account, Address, Asset, Contract, Keypair, Networks, StrKey, TransactionBuilder, rpc, scValToBigInt, xdr,
} from "@stellar/stellar-sdk";
import type { Transaction } from "@stellar/stellar-sdk";
import type { Config, Network } from "../config.ts";
import type { Db } from "../db/client.ts";
import { transactions } from "../db/schema.ts";
import { AppError, badRequest, notFound, providerUnavailable } from "../errors.ts";
import { fetchJson } from "../http.ts";
import type { FetchLike } from "../http.ts";
import { fromUnits, toUnits } from "../amounts.ts";
import { sacAddress } from "./assets.ts";

export interface StellarBalance {
  assetId: string; // canonical registry id: "stellar:" + SAC contract id
  code: string;
  issuer?: string;
  balance: bigint;
  decimals: 7;
  authorized: boolean;
}
export interface StellarAccount {
  exists: boolean;
  balances: StellarBalance[];
  subentries: number;
  sequence: string;
  /** Ledger of the account's last transaction. */
  sequenceLedger: number;
  /** Stroops free for fees: the XLM balance less what the network keeps locked. */
  spendableXlm: bigint;
  /** The account asks senders for a memo (SEP-29), as exchanges do. */
  memoRequired: boolean;
}
export interface TxRecord {
  id: string;
  hash: string;
  status: "submitted" | "succeeded" | "failed";
  ledger?: number;
  resultCode?: string;
  opCode?: string;
}
export interface SubmitInput {
  xdr: string;
  address: string;
  kind: string;
  quoteId?: string;
  flowStepId?: string;
  /** Per-call poll cap (ms); the shorter of this and the client's pollCapMs applies. */
  pollCapMs?: number;
}
export interface StellarClientOptions {
  pollIntervalMs?: number;
  pollCapMs?: number;
}

export const PASSPHRASE: Record<Network, string> = { mainnet: Networks.PUBLIC, testnet: Networks.TESTNET };
// Any valid G address works as the simulation source; it need not exist on-chain.
const SIM_SOURCE = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 7));

const snake = (s: string) => s.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase());
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const HALF_RESERVE = 5_000_000n;
/** The network locks half an XLM per entry: two for the account itself, one for each it holds or sponsors. */
function spendable(a: any): bigint {
  const xlm = (a.balances ?? []).find((b: any) => b.asset_type === "native");
  const entries = 2 + Number(a.subentry_count ?? 0) + Number(a.num_sponsoring ?? 0) - Number(a.num_sponsored ?? 0);
  const free = toUnits(xlm?.balance ?? "0", 7) - toUnits(xlm?.selling_liabilities ?? "0", 7) - HALF_RESERVE * BigInt(entries);
  return free > 0n ? free : 0n;
}

function describeResult(resultXdr: unknown): { resultCode?: string; opCode?: string } {
  if (typeof resultXdr !== "string" || !resultXdr) return {};
  try {
    const top = xdr.TransactionResult.fromXDR(resultXdr, "base64").result;
    // Fee-bump results nest the real outcome under the inner result pair.
    const res: any = top.type === "txFeeBumpInnerFailed" || top.type === "txFeeBumpInnerSuccess"
      ? top.innerResultPair.result.result : top;
    const out: { resultCode: string; opCode?: string } = { resultCode: snake(res.type) };
    if (res.type === "txFailed") {
      for (const r of res.results as any[]) {
        const code: string = r.type === "opInner" ? r.tr.value.type : r.type;
        if (!/Success$/.test(code)) { out.opCode = snake(code); break; }
      }
    }
    return out;
  } catch {
    return {};
  }
}

export class StellarClient {
  config: Config;
  fetch: FetchLike;
  pollIntervalMs: number;
  pollCapMs: number;

  constructor(config: Config, fetchFn: FetchLike, opts: StellarClientOptions = {}) {
    this.config = config;
    this.fetch = fetchFn;
    this.pollIntervalMs = opts.pollIntervalMs ?? 1000;
    this.pollCapMs = opts.pollCapMs ?? 60_000;
  }

  private async horizonAccount(address: string): Promise<any | null> {
    try {
      return await fetchJson(this.fetch, "horizon", `${this.config.horizonUrl}/accounts/${address}`, undefined, { retries: 1 });
    } catch (e) {
      if (e instanceof AppError && e.code === "provider_rejected" && (e.details as any)?.status === 404) return null;
      throw e;
    }
  }

  async getAccount(address: string): Promise<StellarAccount> {
    const a = await this.horizonAccount(address);
    if (!a) return { exists: false, balances: [], subentries: 0, sequence: "0", sequenceLedger: 0, spendableXlm: 0n, memoRequired: false };
    const balances: StellarBalance[] = (a.balances ?? [])
      .filter((b: any) => b.asset_type !== "liquidity_pool_shares")
      .map((b: any): StellarBalance => {
        if (b.asset_type === "native")
          return { assetId: "stellar:" + Asset.native().contractId(PASSPHRASE[this.config.network]), code: "XLM", balance: toUnits(b.balance, 7), decimals: 7, authorized: true };
        return {
          assetId: "stellar:" + sacAddress(b.asset_code, b.asset_issuer, this.config.network),
          code: b.asset_code,
          issuer: b.asset_issuer,
          balance: toUnits(b.balance, 7),
          decimals: 7,
          authorized: b.is_authorized === true,
        };
      });
    return { exists: true, balances, subentries: Number(a.subentry_count ?? 0), sequence: String(a.sequence), sequenceLedger: Number(a.sequence_ledger ?? 0), spendableXlm: spendable(a),
      memoRequired: a.data?.["config.memo_required"] === "MQ==" };
  }

  /** The most `amount` of one classic asset buys of another on Stellar's own exchange right now. undefined = no route. */
  async bestPath(from: Asset, to: Asset, amount: bigint): Promise<{ receive: bigint; path: Asset[] } | undefined> {
    const query = new URLSearchParams({
      source_asset_type: from.getAssetType(),
      ...(from.isNative() ? {} : { source_asset_code: from.getCode(), source_asset_issuer: from.getIssuer()! }),
      source_amount: fromUnits(amount, 7), destination_assets: `${to.getCode()}:${to.getIssuer()}`,
    });
    const r = await fetchJson(this.fetch, "horizon", `${this.config.horizonUrl}/paths/strict-send?${query}`, undefined, { retries: 1 }) as any;
    let best: { receive: bigint; path: Asset[] } | undefined;
    for (const p of r?._embedded?.records ?? []) {
      const receive = toUnits(String(p.destination_amount), 7);
      if (receive > (best?.receive ?? 0n))
        best = { receive, path: (p.path ?? []).map((x: any) => x.asset_type === "native" ? Asset.native() : new Asset(x.asset_code, x.asset_issuer)) };
    }
    return best;
  }

  /** What one whole unit of a classic asset buys of another, in base units. */
  async unitRate(from: { code: string; issuer: string }, to: { code: string; issuer: string }): Promise<bigint> {
    const best = await this.bestPath(new Asset(from.code, from.issuer), new Asset(to.code, to.issuer), toUnits("1", 7));
    if (!best) throw providerUnavailable("horizon");
    return best.receive;
  }

  /** One page of an account's payment operations as Horizon returns them, newest first. */
  async payments(address: string, limit: number, cursor?: string): Promise<any[]> {
    const query = new URLSearchParams({ order: "desc", limit: String(limit), ...(cursor ? { cursor } : {}) });
    const r = await fetchJson(this.fetch, "horizon", `${this.config.horizonUrl}/accounts/${address}/payments?${query}`, undefined, { retries: 1 }) as any;
    return r?._embedded?.records ?? [];
  }

  async getIssuerFlags(issuer: string) {
    const a = await this.horizonAccount(issuer);
    const f = a?.flags ?? {};
    return {
      authRequired: f.auth_required === true,
      authRevocable: f.auth_revocable === true,
      clawback: f.auth_clawback_enabled === true,
    };
  }

  private async rpc(method: string, params: object): Promise<any> {
    const body = await fetchJson(this.fetch, "stellar-rpc", this.config.rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }) as any;
    if (body?.error)
      throw new AppError(502, "provider_rejected", `stellar-rpc ${method} failed`, { provider: "stellar-rpc", error: body.error });
    return body?.result;
  }

  /** Read-only contract call by RPC simulation; returns the raw return ScVal. */
  async simulateRead(contractId: string, method: string, args: xdr.ScVal[] = []): Promise<xdr.ScVal> {
    const op = new Contract(contractId).call(method, ...args);
    const tx = new TransactionBuilder(new Account(SIM_SOURCE, "0"), {
      fee: "100", networkPassphrase: PASSPHRASE[this.config.network],
    }).addOperation(op).setTimeout(30).build();
    const res = await this.rpc("simulateTransaction", { transaction: tx.toXDR() });
    if (res?.error || !res?.results?.[0]?.xdr)
      throw new AppError(502, "provider_rejected", `${method} simulation failed`, { provider: "stellar-rpc", error: res?.error });
    return xdr.ScVal.fromXDR(res.results[0].xdr, "base64");
  }

  /** A contract call for `address` to sign, with the network fee worked out by simulation at `minLedger` or later. */
  async buildContractCall(c: { address: string; sequence: string; contractId: string; method: string; args: xdr.ScVal[]; maxTime: number; minLedger?: number }): Promise<Transaction> {
    const tx = new TransactionBuilder(new Account(c.address, c.sequence), {
      fee: "1000", networkPassphrase: PASSPHRASE[this.config.network], timebounds: { minTime: 0, maxTime: c.maxTime },
    }).addOperation(new Contract(c.contractId).call(c.method, ...c.args)).build();
    const res = await this.rpc("simulateTransaction", { transaction: tx.toXDR() });
    if (Number(res?.latestLedger ?? 0) < (c.minLedger ?? 0)) throw providerUnavailable("stellar-rpc");
    if (res?.error || !res?.transactionData)
      throw new AppError(502, "provider_rejected", `${c.method} simulation failed`, { provider: "stellar-rpc", error: res?.error });
    return rpc.assembleTransaction(tx, res).build();
  }

  async getTokenBalance(contractId: string, address: string): Promise<bigint> {
    return scValToBigInt(await this.simulateRead(contractId, "balance", [Address.fromString(address).toScVal()]));
  }

  /** Throws wrong_network / source_mismatch; returns the network-bound hash. */
  private verifyEnvelope(envelopeXdr: string, address: string): string {
    const passphrase = PASSPHRASE[this.config.network];
    let tx;
    try {
      tx = TransactionBuilder.fromXDR(envelopeXdr, passphrase);
    } catch (e) {
      throw badRequest("invalid_xdr", "could not parse transaction envelope");
    }
    // Fee-bump envelopes are accepted; the source check applies to the inner transaction.
    const inner = "innerTransaction" in tx ? tx.innerTransaction : tx;
    if (inner.source !== address)
      throw badRequest("source_mismatch", "transaction source does not match the requesting address");
    // An envelope carries no passphrase, so prove the network by checking a signature against the hash.
    const hash = Buffer.from(tx.hash());
    const candidates = new Set<string>([inner.source]);
    if ("feeSource" in tx) candidates.add(tx.feeSource);
    const ok = tx.signatures.some((s) =>
      [...candidates].some((k) => {
        const kp = Keypair.fromPublicKey(k);
        return kp.verify(hash, Buffer.from(s.signature.value));
      }));
    if (!ok)
      throw badRequest("wrong_network",
        `no signature is valid for the ${this.config.network} network passphrase`);
    return hash.toString("hex");
  }

  private toRecord(row: typeof transactions.$inferSelect): TxRecord {
    const r = (row.result ?? {}) as { resultCode?: string; opCode?: string; ledger?: number };
    return {
      id: row.id,
      hash: row.hash!,
      status: row.status,
      ...(r.ledger !== undefined ? { ledger: r.ledger } : {}),
      ...(r.resultCode !== undefined ? { resultCode: r.resultCode } : {}),
      ...(r.opCode !== undefined ? { opCode: r.opCode } : {}),
    };
  }

  private async finish(db: Db, id: string, status: "succeeded" | "failed", result: object) {
    const [row] = await db.update(transactions)
      .set({ status, result, updatedAt: new Date() })
      .where(eq(transactions.id, id)).returning();
    if (!row) throw providerUnavailable("transaction-store"); // row vanished (e.g. deleted by a racing attempt)
    return this.toRecord(row);
  }

  async submitSigned(db: Db, input: SubmitInput, reentries = 0): Promise<TxRecord> {
    const xdrHash = createHash("sha256").update(Buffer.from(input.xdr, "base64")).digest("hex");
    const existing = async () =>
      (await db.select().from(transactions).where(eq(transactions.xdrHash, xdrHash)).limit(1))[0];

    const prior = await existing();
    if (prior) {
      if (prior.status !== "submitted") return this.toRecord(prior);
      // Same hash and sequence number, so re-sending can never apply twice.
      return (await this.sendAndPoll(db, prior.id, prior.hash!, input.xdr, false, input.pollCapMs)) ?? this.reenter(db, input, reentries);
    }

    const hash = this.verifyEnvelope(input.xdr, input.address);

    const inserted = await db.insert(transactions).values({
      address: input.address, chain: "stellar", kind: input.kind, hash, xdrHash, status: "submitted",
      quoteId: input.quoteId ?? null, flowStepId: input.flowStepId ?? null,
    }).onConflictDoNothing().returning();
    if (!inserted[0]) {
      // Lost the insert race. Both xdr_hash and hash are unique, so look up by either; a row found by
      // hash with a different xdr_hash is the same transaction (e.g. another envelope signature set).
      const row = await existing() ?? (await db.select().from(transactions).where(eq(transactions.hash, hash)).limit(1))[0];
      if (!row) return this.reenter(db, input, reentries); // winner deleted its row (TRY_AGAIN_LATER)
      if (row.status !== "submitted") return this.toRecord(row);
      // Winner sends; we only poll.
      return (await this.sendAndPoll(db, row.id, row.hash!, undefined, false, input.pollCapMs)) ?? this.reenter(db, input, reentries);
    }
    const id = inserted[0].id;

    return (await this.sendAndPoll(db, id, hash, input.xdr, true, input.pollCapMs))!;
  }

  private reenter(db: Db, input: SubmitInput, reentries: number): Promise<TxRecord> {
    if (reentries >= 2) throw providerUnavailable("transaction-store");
    return this.submitSigned(db, input, reentries + 1);
  }

  private async getRow(db: Db, id: string) {
    return (await db.select().from(transactions).where(eq(transactions.id, id)).limit(1))[0];
  }

  /** found (SUCCESS/FAILED) | not_found | unknown (transient provider failure). Rejections propagate. */
  private async lookup(hash: string): Promise<{ kind: "found" | "not_found" | "unknown"; got?: any }> {
    try {
      const got = await this.rpc("getTransaction", { hash });
      if (got?.status === "SUCCESS" || got?.status === "FAILED") return { kind: "found", got };
      return { kind: got?.status === "NOT_FOUND" ? "not_found" : "unknown" };
    } catch (e) {
      if (e instanceof AppError && e.code === "provider_unavailable") return { kind: "unknown" };
      throw e;
    }
  }

  private async settle(db: Db, id: string, look: { kind: string; got?: any }): Promise<TxRecord | undefined> {
    const got = look.got;
    if (got?.status === "SUCCESS") return this.finish(db, id, "succeeded", { resultCode: "tx_success", ledger: got.ledger });
    if (got?.status === "FAILED") {
      const d = describeResult(got.resultXdr);
      return this.finish(db, id, "failed", { ...d, resultCode: d.resultCode ?? "tx_failed", ledger: got.ledger });
    }
    return undefined;
  }

  /**
   * Poll a `submitted` row once. Final rows return unchanged without any network call.
   * Poll timeouts in submitSigned leave the row `submitted`; callers use this to re-check later.
   */
  async refresh(db: Db, id: string): Promise<TxRecord> {
    const row = await this.getRow(db, id);
    if (!row) throw notFound("transaction_not_found", "unknown transaction");
    if (row.status !== "submitted") return this.toRecord(row);
    return (await this.settle(db, id, await this.lookup(row.hash!))) ?? this.toRecord(row);
  }

  /** Returns undefined only when a poll-only caller finds its row deleted. */
  private async sendAndPoll(db: Db, id: string, hash: string, envelope?: string, fresh = false, pollCapMs?: number): Promise<TxRecord | undefined> {
    if (envelope && !fresh) {
      // An earlier send may have landed (timeout/5xx); never re-send a transaction that is already known.
      const look = await this.lookup(hash);
      const known = await this.settle(db, id, look);
      if (known) return known;
      if (look.kind === "unknown") { // cannot tell whether it landed; do not send blind
        const row = await this.getRow(db, id);
        return row ? this.toRecord(row) : undefined;
      }
    }
    const sent = envelope ? await this.rpc("sendTransaction", { transaction: envelope }) : undefined;
    // DUPLICATE means RPC already has it: treat as accepted and poll.
    if (sent?.status === "ERROR") {
      // e.g. txBAD_SEQ because it already applied: the ledger is the source of truth.
      const look = await this.lookup(hash);
      const known = await this.settle(db, id, look);
      if (known) return known;
      if (look.kind === "unknown") { // leave submitted; refresh() will resolve it
        const row = await this.getRow(db, id);
        return row ? this.toRecord(row) : undefined;
      }
      const d = describeResult(sent.errorResultXdr);
      return this.finish(db, id, "failed", { ...d, resultCode: d.resultCode ?? "send_error" });
    }
    if (sent?.status === "TRY_AGAIN_LATER") {
      if (fresh) await db.delete(transactions).where(eq(transactions.id, id)); // never accepted; allow a clean retry
      throw providerUnavailable("stellar-rpc");
    }

    const deadline = Date.now() + Math.min(this.pollCapMs, pollCapMs ?? Infinity);
    for (;;) {
      if (!envelope) { // race loser: the winner may already have finalized (or deleted) the row
        const cur = await this.getRow(db, id);
        if (!cur) return undefined;
        if (cur.status !== "submitted") return this.toRecord(cur);
      }
      const done = await this.settle(db, id, await this.lookup(hash));
      if (done) return done;
      if (Date.now() >= deadline) break;
      await sleep(this.pollIntervalMs);
    }
    // Poll timeout: still pending, returned as "submitted" (no throw); see refresh().
    const row = await this.getRow(db, id);
    return row ? this.toRecord(row) : undefined;
  }
}
