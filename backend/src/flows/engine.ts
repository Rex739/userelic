/*
 * Flow engine: runs a flow's steps in order, persisting every state change.
 *
 * Concurrency: every state change happens inside a transaction that first takes `SELECT … FOR UPDATE` on the flow
 * row, so advance/sign calls on one flow (HTTP requests and the worker) are serialized.
 *
 * Crash safety: each step's idempotency key is written when the step is created. A signature is turned into the
 * exact payload to send (relayer envelope or signed XDR) and committed with the step `submitted` BEFORE anything is
 * sent; sending happens in a later locked transaction. A step left `submitted` (crash, relayer 202, unknown Stellar
 * outcome, provider outage) is re-sent with the same stored payload and the same Idempotency-Key — the relayer
 * returns its recorded result, and StellarClient.submitSigned is idempotent by envelope hash — never a new key.
 */
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import {
  Account, Asset, Keypair, Memo, Operation, StrKey, TransactionBuilder,
} from "@stellar/stellar-sdk";
import type { Transaction, xdr } from "@stellar/stellar-sdk";
import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { flowSteps, flows } from "../db/schema.ts";
import { fromUnits, parseJsonRaw } from "../amounts.ts";
import { AppError, badRequest, conflict, notFound, providerUnavailable } from "../errors.ts";
import { isStellarAccount } from "../http.ts";
import type { FetchLike } from "../http.ts";
import { DEPOSIT_TTL_SEC, HOT_CONTRACT, HotBridge, depositArgs, registerKeyTx, withdrawalMessage } from "../providers/hot.ts";
import { byTemplar, normTemplarId } from "../providers/templar.ts";
import type { TemplarClient } from "../providers/templar.ts";
import { XOXNO_CONTROLLER, XoxnoClient, explainRefusal } from "../providers/xoxno.ts";
import type { XoxnoAction } from "../providers/xoxno.ts";
import { registry } from "../registry/service.ts";
import { PASSPHRASE } from "../stellar/client.ts";
import type { StellarAccount, StellarClient } from "../stellar/client.ts";
import { AccountService } from "../templar/account.ts";
import { base58Encode, buildExecuteMessage, buildExecutePayload, nearSignature, sep53Digest } from "../templar/sep53.ts";
import type { ExecutionParameters, NearTx } from "../templar/sep53.ts";
import { planFlow } from "./plans.ts";
import type { FlowParams, FlowType, PrepareStepKind } from "./plans.ts";

export type StepStatus = "pending" | "awaiting_signature" | "submitted" | "succeeded" | "failed";
export interface StepError { code: string; message: string; details?: object }
export interface FlowStepView {
  position: number;
  kind: string;
  status: StepStatus;
  description: string;
  signing?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: StepError;
}
export interface FlowView {
  id: string;
  type: FlowType;
  provider: "templar" | "xoxno";
  status: "active" | "succeeded" | "failed";
  currentStep: number;
  steps: FlowStepView[];
}

export interface AdvanceOptions { wait?: boolean; refresh?: boolean }

export interface EngineDeps {
  config: Config;
  templar?: TemplarClient;
  stellar?: StellarClient;
  fetch: FetchLike;
  now: () => Date;
  /** Cap on the in-request Stellar poll after sending (default FLOW_STELLAR_POLL_CAP_MS). */
  stellarPollCapMs?: number;
}

/**
 * Sending a signed Stellar transaction happens under the flow's row lock (and so holds a pool connection); poll for
 * its outcome only briefly. An unknown outcome leaves the step `submitted` with next_check_at, and the worker (or a
 * read) resolves it later via StellarClient.refresh.
 */
export const FLOW_STELLAR_POLL_CAP_MS = 5_000;

/** Re-check interval for a relayer submission or Stellar transaction still in flight. */
export const POLL_MS = 5_000;
const WAIT_BASE_MS = 15_000; // bridge polling, doubling per poll up to WAIT_MAX_MS
const WAIT_MAX_MS = 10 * 60_000;
const RETRY_BASE_MS = 5_000; // transient provider errors, doubling up to RETRY_MAX_MS
const RETRY_MAX_MS = 5 * 60_000;
/** A Stellar transaction to sign is valid for this long; it is rebuilt a minute before it runs out. */
const STELLAR_TX_TTL_SEC = 15 * 60;
const REBUILD_MARGIN_SEC = 60;
/** Shorter, because a contract call's fee is worked out for the moment it is built. */
const XOXNO_TX_TTL_SEC = 5 * 60;
const HOT_REBUILD_MARGIN_SEC = 15; // a HOT deposit is only valid for DEPOSIT_TTL_SEC
/** A withdrawal must be signed this long before its deadline, which leaves time to carry it out. */
const INTENT_SIGN_MARGIN_MS = 5 * 60_000;
const BASE_FEE = "1000";
const MAX_LOOP = 64;
const TEMPLAR_CHAIN = "stellar:mainnet";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type FlowRow = typeof flows.$inferSelect;
type StepRow = typeof flowSteps.$inferSelect;
type StepSet = Partial<Omit<StepRow, "id" | "flowId" | "idempotencyKey">>;
type Obj = Record<string, any>;

const accountOf = (flow: FlowRow): string => {
  const { accountId } = flow.params as FlowParams;
  if (!accountId) throw new AppError(500, "flow_corrupt", "the flow has no lending account");
  return accountId;
};
const flowNotFound = (flowId: string) => notFound("flow_not_found", "unknown flow", { flowId });
const unexpected = (provider: string, field: string) =>
  new AppError(502, "provider_unavailable", `${provider} returned an unexpected response`, { provider, field });
const errJson = (e: AppError): StepError => ({ code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) });
const backoff = (base: number, max: number, n: number) => Math.min(base * 2 ** Math.max(0, n - 1), max);

/** Provider outages, rate limits and missing configuration are retried later; anything else fails the step. */
function isTransient(e: AppError): boolean {
  if (e.code === "provider_unavailable" || e.code === "provider_not_configured" || e.code === "pow_exhausted") return true;
  return e.code === "provider_rejected" && (e.details as { status?: number } | undefined)?.status === 429;
}

/** Templar asset id -> lending TokenConfig. */
function tokenConfig(templarId: string): { contract: string; tokenType: "nep141" | "nep245"; tokenId: string | null } {
  const id = normTemplarId(templarId);
  const mt = /^nep245:([^:]+):(.+)$/.exec(id);
  if (mt) return { contract: mt[1]!, tokenType: "nep245", tokenId: mt[2]! };
  const ft = /^nep141:(.+)$/.exec(id);
  if (ft) return { contract: ft[1]!, tokenType: "nep141", tokenId: null };
  throw unexpected("templar", "asset id");
}
/** Templar asset id -> the bridge's nearTokenId (`<contract>:<token>` for NEP-245, `<contract>` for NEP-141). */
function nearTokenId(templarId: string): string {
  const t = tokenConfig(templarId);
  return t.tokenId === null ? t.contract : `${t.contract}:${t.tokenId}`;
}

/**
 * The bridge attributes a Stellar deposit by its memo ("must be attached or the deposit is unattributable"), and a
 * Soroban transaction cannot carry a memo. Templar's bridge therefore takes only classic assets (payment operation +
 * memo); HOT's bridge names the receiver in the contract call and takes both.
 */
export function assertMemoDepositable(asset: { id: string; code: string; kind: string; issuer: string | null }): void {
  if (asset.kind !== "classic" || !asset.issuer)
    throw badRequest("deposit_unsupported",
      `${asset.code} is a Soroban token: a bridge deposit needs a memo, which Soroban transactions cannot carry`, { assetId: asset.id });
}

/** `now` marks a signing payload past its expiresAt with `expired: true` (refresh with POST /v1/flows/:id/refresh). */
const MAX_PREVIOUS = 10;
const remember = (list: unknown, item: unknown): string[] =>
  [...(Array.isArray(list) ? (list as string[]) : []), ...(typeof item === "string" ? [item] : [])].slice(-MAX_PREVIOUS);

/** Does `signatureBase64` sign one of the step's earlier (replaced) messages? */
function signsPrevious(address: string, input: Obj, signatureBase64: string): boolean {
  const digests = Array.isArray(input.previousDigests) ? (input.previousDigests as string[]) : [];
  const sig = Buffer.from(signatureBase64, "base64");
  if (sig.length !== 64) return false;
  const kp = Keypair.fromPublicKey(address);
  return digests.some((d) => kp.verify(Buffer.from(d, "hex"), sig));
}

export function toView(flow: FlowRow, steps: StepRow[], now: Date = new Date()): FlowView {
  const signingOf = (s: StepRow): Obj => {
    const signing = s.signing as Obj;
    const exp = signing.expiresAt;
    return typeof exp === "string" && Date.parse(exp) <= now.getTime() ? { ...signing, expired: true } : signing;
  };
  return {
    id: flow.id, type: flow.type, provider: (flow.params as FlowParams).provider ?? "templar", status: flow.status, currentStep: flow.currentStep,
    steps: steps.map((s) => ({
      position: s.position, kind: s.kind, status: s.status, description: s.description,
      ...(s.status === "awaiting_signature" && s.signing ? { signing: signingOf(s) } : {}),
      ...(s.result ? { result: s.result as Obj } : {}),
      ...(s.error ? { error: s.error as StepError } : {}),
    })),
  };
}

async function loadViews(db: Db, rows: FlowRow[], now?: Date): Promise<FlowView[]> {
  if (!rows.length) return [];
  const steps = await db.select().from(flowSteps).where(inArray(flowSteps.flowId, rows.map((r) => r.id))).orderBy(asc(flowSteps.position));
  return rows.map((f) => toView(f, steps.filter((s) => s.flowId === f.id), now));
}

/** Read-only views of an address's active flows, newest first (portfolio `openFlows`). */
export async function openFlowViews(db: Db, address: string, now?: Date, limit = 20): Promise<FlowView[]> {
  const rows = await db.select().from(flows).where(and(eq(flows.address, address), eq(flows.status, "active")))
    .orderBy(desc(flows.createdAt)).limit(limit);
  return loadViews(db, rows, now);
}

export async function flowAddress(db: Db, flowId: string): Promise<string> {
  const [flow] = UUID.test(flowId) ? await db.select({ address: flows.address }).from(flows).where(eq(flows.id, flowId)) : [];
  if (!flow) throw flowNotFound(flowId);
  return flow.address;
}

/** Refuses while another action may be about to use the money in the lending account. */
export async function assertNoActiveFlow(db: Db, address: string): Promise<void> {
  const [open] = await db.select({ id: flows.id }).from(flows)
    .where(and(eq(flows.address, address), eq(flows.status, "active"), ne(flows.type, "account"))).limit(1);
  if (open) throw conflict("flow_in_progress", "finish or cancel the current loan action first", { flowId: open.id });
}

/** Active flows whose current step is due for backend work (the worker's queue). */
export async function dueFlowIds(db: Db, now: Date, limit = 50): Promise<string[]> {
  const rows = await db.select({ id: flows.id }).from(flows)
    .innerJoin(flowSteps, and(eq(flowSteps.flowId, flows.id), eq(flowSteps.position, flows.currentStep)))
    .where(and(
      eq(flows.status, "active"),
      inArray(flowSteps.status, ["pending", "submitted", "succeeded", "failed"]),
      or(isNull(flowSteps.nextCheckAt), lte(flowSteps.nextCheckAt, now)),
    ))
    .orderBy(asc(flowSteps.nextCheckAt)).limit(limit);
  return rows.map((r) => r.id);
}

export class FlowEngine {
  d: EngineDeps;
  constructor(deps: EngineDeps) {
    this.d = deps;
  }

  private templar(): TemplarClient {
    if (!this.d.templar) throw new AppError(503, "provider_not_configured", "templar API key is not configured", { provider: "templar" });
    return this.d.templar;
  }
  private stellar(): StellarClient {
    if (!this.d.stellar) throw new AppError(503, "provider_not_configured", "stellar client is not configured", { provider: "stellar" });
    return this.d.stellar;
  }

  private hot(): HotBridge {
    return new HotBridge(this.d.config, this.d.fetch);
  }

  // ---- public API ----

  /** Refuses to send a classic asset to an account that has not accepted it: the bridge could not pay it out. */
  async assertCanReceive(db: Db, address: string, assetId: string): Promise<void> {
    const asset = await registry.get(db, assetId);
    if (asset.kind !== "classic") return;
    const { balances } = await this.stellar().getAccount(address);
    if (!balances.some((b) => b.assetId === assetId && b.authorized))
      throw badRequest("destination_cannot_receive", `your Stellar account does not accept ${asset.code} yet`, { assetId });
  }

  /**
   * Create a flow and run it until it needs a signature or must wait. `accountExists` (with `accountId`) skips the
   * universal-account lookup when the caller already did it; false prepends the account-creation signature.
   * An `account` flow reuses the address's open account flow, if any.
   */
  async start(db: Db, type: FlowType, address: string, params: Partial<FlowParams> & { accountExists?: boolean }): Promise<FlowView> {
    if (!isStellarAccount(address)) throw badRequest("invalid_address", "expected a Stellar G... account address");
    const { accountExists: known, ...rest } = params;
    let accountExists = known;
    let accountId = rest.accountId;
    if (rest.provider === "xoxno") accountExists = true; // XOXNO opens an account with the first deposit
    else if (accountExists === undefined || !accountId) {
      const ua = await this.templar().uaDerive(address);
      accountId = ua.accountId;
      accountExists = ua.exists;
    }
    const p: FlowParams = { ...rest, ...(accountId ? { accountId } : {}) };
    if (type === "account") {
      const [open] = await db.select({ id: flows.id }).from(flows)
        .where(and(eq(flows.address, address), eq(flows.type, "account"), eq(flows.status, "active")))
        .orderBy(desc(flows.createdAt)).limit(1);
      if (open) return this.advance(db, open.id);
    }
    const steps = planFlow(type, p, accountExists);
    const id = randomUUID();
    const now = this.d.now();
    await db.transaction(async (tx) => {
      await tx.insert(flows).values({
        id, address, type, marketId: p.marketId ?? null, params: p, status: steps.length ? "active" : "succeeded",
        currentStep: 0, createdAt: now, updatedAt: now,
      });
      if (steps.length)
        await tx.insert(flowSteps).values(steps.map((s, i) => ({
          flowId: id, position: i, kind: s.kind, description: s.description, input: s.input, status: "pending" as const,
          idempotencyKey: `${id}:${i}`, createdAt: now, updatedAt: now,
        })));
    });
    return this.advance(db, id);
  }

  /**
   * Run backend-only steps until one needs a signature, must wait (next_check_at), or the flow ends.
   * - `wait: false` (GET, worker): if another caller holds the flow lock, return the read-only view at once instead
   *   of queueing behind it (`FOR UPDATE SKIP LOCKED`).
   * - `refresh: false` (GET, worker): never rebuild an expired signing payload (that costs proof-of-work or Horizon
   *   reads); the view marks it `expired: true` and the client asks for a new one with an explicit refresh.
   */
  async advance(db: Db, flowId: string, opts: AdvanceOptions = {}): Promise<FlowView> {
    const { wait = true, refresh = true } = opts;
    const out = await this.locked(db, flowId, async (tx, flow) => {
      await this.run(tx, flow, refresh);
      return this.viewOf(tx, flowId);
    }, !wait);
    return out ?? this.view(db, flowId);
  }

  /** Read a flow without running anything. */
  async view(db: Db, flowId: string): Promise<FlowView> {
    if (!UUID.test(flowId)) throw flowNotFound(flowId);
    const [flow] = await db.select().from(flows).where(eq(flows.id, flowId));
    if (!flow) throw flowNotFound(flowId);
    return (await loadViews(db, [flow], this.d.now()))[0]!;
  }

  /**
   * Accept the signature for the current `awaiting_signature` step: a signed Stellar transaction (`signedXdr`) for a
   * stellar_tx step, a SEP-53 signature (base64) for a ua_sign step. The payload to send is committed with the step
   * `submitted` first; then the flow is advanced, which sends it under the step's stored idempotency key.
   */
  async sign(db: Db, flowId: string, body: { signedXdr?: string; signature?: string }): Promise<FlowView> {
    const hasXdr = typeof body.signedXdr === "string" && body.signedXdr.length > 0;
    const hasSig = typeof body.signature === "string" && body.signature.length > 0;
    if (hasXdr === hasSig) throw badRequest("invalid_request", "send exactly one of signedXdr or signature");
    await this.locked(db, flowId, async (tx, flow) => {
      const step = flow.status === "active" ? await this.stepAt(tx, flow.id, flow.currentStep) : undefined;
      if (!step || step.status !== "awaiting_signature")
        throw conflict("unexpected_signature", "the flow is not waiting for a signature",
          { flowId, flowStatus: flow.status, currentStep: flow.currentStep, stepStatus: step?.status ?? null });
      const now = this.d.now();
      const signing = (step.signing ?? {}) as Obj;
      const expired = typeof signing.expiresAt === "string" && Date.parse(signing.expiresAt) <= now.getTime();
      const input = step.input as Obj;
      let next: Obj;
      if (step.kind === "stellar_tx") {
        if (!hasXdr) throw conflict("unexpected_signature", "this step needs a signed Stellar transaction (signedXdr)", { kind: step.kind });
        let env: ReturnType<typeof TransactionBuilder.fromXDR>;
        try {
          env = TransactionBuilder.fromXDR(body.signedXdr!, PASSPHRASE[this.d.config.network]);
        } catch {
          throw badRequest("invalid_xdr", "could not parse transaction envelope");
        }
        const hashBytes = Buffer.from(env.hash());
        const hash = hashBytes.toString("hex");
        const previous = Array.isArray(input.previousTxHashes) ? (input.previousTxHashes as string[]) : [];
        if (expired || previous.includes(hash))
          throw conflict("signature_expired", "this transaction has expired and was replaced; refresh the flow with POST /v1/flows/:id/refresh for a new one");
        if (hash !== input.txHash) throw badRequest("signed_xdr_mismatch", "the signed transaction is not the one this step asked for");
        // The hash does not cover signatures: require the source account's signature before committing anything.
        const source = Keypair.fromPublicKey(flow.address);
        if (!env.signatures.some((sig) => source.verify(hashBytes, Buffer.from(sig.signature.value))))
          throw badRequest("invalid_signature", "the transaction is not signed by the flow's Stellar account");
        next = { ...input, signedXdr: body.signedXdr };
      } else if (step.kind === "ua_sign" || step.kind === "intent_sign") {
        if (!hasSig) throw conflict("unexpected_signature", "this step needs a SEP-53 message signature (signature)", { kind: step.kind });
        if (expired) throw conflict("signature_expired", "the message to sign has expired; refresh the flow for a new one");
        const message = String(signing.message);
        try {
          next = step.kind === "ua_sign"
            ? { ...input, payload: buildExecutePayload(flow.address, message, body.signature!) }
            : { ...input, message, signature: nearSignature(flow.address, message, body.signature!) };
        } catch (e) {
          if (e instanceof AppError && e.code === "invalid_signature" && signsPrevious(flow.address, input, body.signature!))
            throw conflict("signature_expired", "this signature is for a message that expired and was replaced; sign the current one");
          throw e;
        }
      } else {
        throw conflict("unexpected_signature", "this step does not take a signature", { kind: step.kind });
      }
      await this.updateStep(tx, step, { status: "submitted", input: next, nextCheckAt: now });
    });
    return this.advance(db, flowId);
  }

  /**
   * Stop a flow that is waiting for its user. Nothing is in flight then, so what already happened stays as it is and
   * any money left in the lending account can be returned or used. Any other state is 409.
   */
  async cancel(db: Db, flowId: string): Promise<FlowView> {
    await this.locked(db, flowId, async (tx, flow) => {
      const step = flow.status === "active" ? await this.stepAt(tx, flow.id, flow.currentStep) : undefined;
      if (step?.status !== "awaiting_signature")
        throw conflict("cannot_cancel", "only a step that waits for a signature can be cancelled", { flowStatus: flow.status, stepStatus: step?.status ?? null });
      await this.updateStep(tx, step, { status: "failed", signing: null, nextCheckAt: null, error: { code: "cancelled", message: "cancelled by the user" } });
      await this.setFlow(tx, flow, { status: "failed" });
    });
    return this.view(db, flowId);
  }

  // ---- locking and persistence ----

  /** Run `fn` holding the flow row lock. With `skip`, returns undefined instead of waiting when the lock is taken. */
  private async locked<T>(db: Db, flowId: string, fn: (tx: Db, flow: FlowRow) => Promise<T>, skip = false): Promise<T | undefined> {
    if (!UUID.test(flowId)) throw flowNotFound(flowId);
    return db.transaction(async (t) => {
      const tx = t as unknown as Db;
      const flow = await this.acquire(tx, flowId, skip);
      if (flow === "locked") return undefined; // absent or held by someone else; the caller's view() tells which
      if (!flow) throw flowNotFound(flowId);
      return fn(tx, flow);
    });
  }

  /** `SELECT … FOR UPDATE [SKIP LOCKED]` on the flow row. With `skip`, an empty result is reported as "locked". */
  protected async acquire(tx: Db, flowId: string, skip: boolean): Promise<FlowRow | "locked" | undefined> {
    const [flow] = await tx.select().from(flows).where(eq(flows.id, flowId)).for("update", skip ? { skipLocked: true } : undefined);
    return flow ?? (skip ? "locked" : undefined);
  }

  private async viewOf(tx: Db, flowId: string): Promise<FlowView> {
    const [flow] = await tx.select().from(flows).where(eq(flows.id, flowId));
    return (await loadViews(tx, [flow!], this.d.now()))[0]!;
  }

  private async stepAt(tx: Db, flowId: string, position: number): Promise<StepRow | undefined> {
    const [s] = await tx.select().from(flowSteps).where(and(eq(flowSteps.flowId, flowId), eq(flowSteps.position, position)));
    return s;
  }

  /** The closest earlier step of `kind`. */
  private async before(tx: Db, step: StepRow, kind: string): Promise<StepRow | undefined> {
    const [s] = await tx.select().from(flowSteps)
      .where(and(eq(flowSteps.flowId, step.flowId), eq(flowSteps.kind, kind), lt(flowSteps.position, step.position)))
      .orderBy(desc(flowSteps.position)).limit(1);
    return s;
  }

  private async updateStep(tx: Db, step: StepRow, set: StepSet): Promise<void> {
    await tx.update(flowSteps).set({ ...set, updatedAt: this.d.now() }).where(eq(flowSteps.id, step.id));
  }

  private async setFlow(tx: Db, flow: FlowRow, set: Partial<Pick<FlowRow, "status" | "currentStep">>): Promise<FlowRow> {
    const [row] = await tx.update(flows).set({ ...set, updatedAt: this.d.now() }).where(eq(flows.id, flow.id)).returning();
    return row!;
  }

  // ---- the loop ----

  private async run(tx: Db, start: FlowRow, refresh: boolean): Promise<void> {
    let flow = start;
    for (let i = 0; i < MAX_LOOP && flow.status === "active"; i++) {
      const step = await this.stepAt(tx, flow.id, flow.currentStep);
      if (!step) { flow = await this.setFlow(tx, flow, { status: "succeeded" }); return; }
      if (step.status === "succeeded") { flow = await this.setFlow(tx, flow, { currentStep: flow.currentStep + 1 }); continue; }
      if (step.status === "failed") { flow = await this.setFlow(tx, flow, { status: "failed" }); return; }
      const now = this.d.now();
      if (step.nextCheckAt && step.nextCheckAt > now) return;
      if (step.status === "awaiting_signature") {
        // A signing payload with an expiry (create message block reference, Stellar time bounds) is rebuilt once
        // stale, but only on an explicit refresh/sign/start, never on a read.
        const exp = (step.signing as Obj | null)?.expiresAt;
        if (!refresh || typeof exp !== "string" || Date.parse(exp) > now.getTime()) return;
      }
      if (!(await this.guard(tx, step, (sp) => this.execute(sp, flow, step)))) {
        const after = await this.stepAt(tx, flow.id, flow.currentStep);
        if (after?.status !== "failed") return; // transient: retried at next_check_at
        continue;
      }
      const after = (await this.stepAt(tx, flow.id, flow.currentStep))!;
      if (after.status === "awaiting_signature") return;
      if ((after.status === "pending" || after.status === "submitted") && (!after.nextCheckAt || after.nextCheckAt > now)) return;
    }
  }

  /**
   * Run a step handler inside a savepoint. AppErrors become step state: transient ones schedule a retry (and are
   * shown as result.lastError), others fail the step. Anything else is a bug and propagates.
   */
  private async guard(tx: Db, step: StepRow, fn: (sp: Db) => Promise<void>): Promise<boolean> {
    try {
      await tx.transaction(async (sp) => fn(sp as unknown as Db));
      return true;
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      const now = this.d.now();
      if (isTransient(e)) {
        const input = step.input as Obj;
        const retries = Number(input.retries ?? 0) + 1;
        await this.updateStep(tx, step, {
          input: { ...input, retries },
          nextCheckAt: new Date(now.getTime() + backoff(RETRY_BASE_MS, RETRY_MAX_MS, retries)),
          result: { ...((step.result as Obj | null) ?? {}), lastError: { ...errJson(e), at: now.toISOString() } },
        });
      } else {
        await this.updateStep(tx, step, { status: "failed", error: errJson(e), nextCheckAt: null });
      }
      return false;
    }
  }

  private execute(tx: Db, flow: FlowRow, step: StepRow): Promise<void> {
    const submitted = step.status === "submitted";
    switch (step.kind) {
      case "stellar_tx": return submitted ? this.sendStellar(tx, flow, step) : this.buildStellar(tx, flow, step);
      case "ua_sign": return submitted ? this.sendUa(tx, flow, step) : this.buildUa(tx, flow, step);
      case "prepare": return this.prepare(tx, flow, step);
      case "wait_deposit": return this.waitDeposit(tx, flow, step);
      case "wait_withdraw": return this.waitWithdraw(tx, step);
      case "intent_sign": return submitted ? this.sendIntent(tx, flow, step) : this.buildIntent(tx, flow, step);
      case "wait_payout": return this.waitPayout(tx, flow, step);
      default: throw new AppError(500, "unknown_step_kind", `unknown step kind ${step.kind}`);
    }
  }

  private async wait(tx: Db, step: StepRow, extra: Obj = {}): Promise<void> {
    const input = step.input as Obj;
    const polls = Number(input.polls ?? 0) + 1;
    await this.updateStep(tx, step, {
      input: { ...input, polls }, nextCheckAt: new Date(this.d.now().getTime() + backoff(WAIT_BASE_MS, WAIT_MAX_MS, polls)),
      result: { ...((step.result as Obj | null) ?? {}), ...extra },
    });
  }

  // ---- stellar_tx ----

  private async depositCounts(accountId: string, depositAddress: string, templarAssetId: string, amount: string) {
    const r = (await this.templar().depositStatus(accountId)) as Obj | null;
    if (!r || !Array.isArray(r.deposits)) throw unexpected("templar", "deposits");
    const counts = { completed: 0, failed: 0 };
    for (const d of r.deposits as Obj[]) {
      if (d?.depositAddress !== depositAddress || d?.amount !== amount) continue;
      if (typeof d.defuseAssetId !== "string" || normTemplarId(d.defuseAssetId) !== normTemplarId(templarAssetId)) continue;
      if (d.status === "COMPLETED") counts.completed++;
      else if (d.status === "FAILED") counts.failed++;
    }
    return counts;
  }

  /** Ask the user to sign `built`. A transaction it replaces is remembered, so signing that one says it expired. */
  private async askStellar(tx: Db, step: StepRow, built: Transaction, maxTime: number, marginSec: number, extra: Obj = {}): Promise<void> {
    const input = step.input as Obj;
    await this.updateStep(tx, step, {
      status: "awaiting_signature", nextCheckAt: null,
      input: {
        ...input, ...extra, txHash: Buffer.from(built.hash()).toString("hex"),
        ...(input.txHash ? { previousTxHashes: remember(input.previousTxHashes, input.txHash) } : {}),
      },
      signing: {
        kind: "stellar_tx", xdr: built.toXDR(), networkPassphrase: built.networkPassphrase, description: step.description,
        expiresAt: new Date((maxTime - marginSec) * 1000).toISOString(),
      },
    });
  }

  /** The user's account, as of `minLedger` or later, holding enough of what the call takes. */
  private async payer(tx: Db, flow: FlowRow, minLedger = 0): Promise<{ account: StellarAccount; held: (assetId: string) => Promise<bigint> }> {
    const stellar = this.stellar();
    const account = await stellar.getAccount(flow.address);
    if (!account.exists) throw badRequest("account_not_found", "the Stellar account does not exist on this network");
    if (account.sequenceLedger < minLedger) throw providerUnavailable("horizon"); // not caught up with the previous step
    return {
      account,
      held: async (assetId) => (await registry.get(tx, assetId)).kind === "classic"
        ? account.balances.find((b) => b.assetId === assetId)?.balance ?? 0n
        : stellar.getTokenBalance(assetId.slice("stellar:".length), flow.address),
    };
  }

  /** Build a contract call that takes `pays` of `assetId` from the wallet, and ask the user to sign it. */
  private async askContractCall(tx: Db, flow: FlowRow, step: StepRow, c: {
    contractId: string; method: string; args: () => xdr.ScVal[]; pays: bigint; assetId: string; maxTime: number; marginSec: number; minLedger?: number;
    payer?: Awaited<ReturnType<FlowEngine["payer"]>>;
  }): Promise<void> {
    const { account, held } = c.payer ?? await this.payer(tx, flow, c.minLedger);
    const available = c.pays > 0n ? await held(c.assetId) : 0n;
    if (available < c.pays)
      throw badRequest("insufficient_balance", `your Stellar account does not hold that much ${(await registry.get(tx, c.assetId)).code}`,
        { assetId: c.assetId, available: available.toString() });
    const built = await this.stellar().buildContractCall({
      address: flow.address, sequence: account.sequence, contractId: c.contractId, method: c.method, args: c.args(), maxTime: c.maxTime, minLedger: c.minLedger,
    });
    if (account.spendableXlm < BigInt(built.fee))
      throw badRequest("insufficient_xlm", "your Stellar account needs more XLM for the network fee", { needed: built.fee, available: account.spendableXlm.toString() });
    await this.askStellar(tx, step, built, c.maxTime, c.marginSec);
  }

  /** Build one XOXNO action. After a step of this flow, only data that includes that step is used. */
  private async buildXoxno(tx: Db, flow: FlowRow, step: StepRow): Promise<void> {
    const input = step.input as { xoxno: XoxnoAction; assetId: string; amount: string };
    const { marketId } = flow.params as FlowParams;
    const minLedger = Number(((await this.before(tx, step, "stellar_tx"))?.result as Obj | null)?.ledger ?? 0);
    const payer = await this.payer(tx, flow, minLedger);
    const held = input.xoxno === "repay" ? await payer.held(input.assetId) : 0n;
    const call = await new XoxnoClient(this.stellar()).call(flow.address, marketId!, input.xoxno, BigInt(input.amount), held);
    if (!call) {
      if (minLedger) throw providerUnavailable("stellar-rpc"); // the deposit that opened the account is not visible yet
      throw badRequest("position_not_found", "there is no such position at XOXNO");
    }
    await this.askContractCall(tx, flow, step, {
      contractId: XOXNO_CONTROLLER, method: input.xoxno, args: () => call.args, pays: call.pays, assetId: input.assetId, payer, minLedger,
      maxTime: Math.floor(this.d.now().getTime() / 1000) + XOXNO_TX_TTL_SEC, marginSec: REBUILD_MARGIN_SEC,
    }).catch((e) => { throw explainRefusal(e); });
  }

  /** Build the call to HOT's contract that deposits into the user's lending account. */
  private async buildHotDeposit(tx: Db, flow: FlowRow, step: StepRow): Promise<void> {
    const input = step.input as Obj;
    const asset = await registry.get(tx, input.assetId);
    const contractId = asset.id.slice("stellar:".length);
    const amount = BigInt(input.amount);
    const now = this.d.now();
    const maxTime = Math.floor(now.getTime() / 1000) + DEPOSIT_TTL_SEC;
    await this.askContractCall(tx, flow, step, {
      contractId: HOT_CONTRACT, method: "deposit", pays: amount, assetId: asset.id, maxTime, marginSec: HOT_REBUILD_MARGIN_SEC,
      args: () => depositArgs({ from: flow.address, accountId: accountOf(flow), contractId, amount, now }),
    });
  }

  /** Build the bridge payment (a classic payment carrying the deposit memo) for the user to sign. */
  private async buildStellar(tx: Db, flow: FlowRow, step: StepRow): Promise<void> {
    const input = step.input as Obj;
    if (input.xoxno) return this.buildXoxno(tx, flow, step);
    if (input.via === "hot") return this.buildHotDeposit(tx, flow, step);
    const stellar = this.stellar();
    const asset = await registry.get(tx, input.assetId);
    assertMemoDepositable(asset);
    const dep = await this.templar().depositAddress(accountOf(flow));
    if (!StrKey.isValidEd25519PublicKey(dep.address)) throw unexpected("templar", "address");
    // Matching deposits already on record are not ours: wait_deposit needs one more than this.
    const baseline = input.baseline ?? await this.depositCounts(accountOf(flow), dep.address, input.templarAssetId, input.amount);
    const acct = await stellar.getAccount(flow.address);
    if (!acct.exists) throw badRequest("account_not_found", "the Stellar account does not exist on this network");
    let memo: Memo;
    try { memo = Memo.text(dep.memo); } catch { throw unexpected("templar", "memo"); }
    const passphrase = PASSPHRASE[this.d.config.network];
    const maxTime = Math.floor(this.d.now().getTime() / 1000) + STELLAR_TX_TTL_SEC;
    const builder = new TransactionBuilder(new Account(flow.address, acct.sequence), {
      fee: BASE_FEE, networkPassphrase: passphrase, timebounds: { minTime: 0, maxTime }, memo,
    });
    const built = builder.addOperation(Operation.payment({
      destination: dep.address, asset: new Asset(asset.code, asset.issuer!), amount: fromUnits(BigInt(input.amount), 7),
    })).build();
    await this.askStellar(tx, step, built, maxTime, REBUILD_MARGIN_SEC, { baseline, depositAddress: dep.address, memo: dep.memo });
  }

  private async sendStellar(tx: Db, flow: FlowRow, step: StepRow): Promise<void> {
    const stellar = this.stellar();
    const prior = (step.result ?? {}) as Obj;
    const action = (step.input as Obj).xoxno as XoxnoAction | undefined;
    const rec = typeof prior.transactionId === "string"
      ? await stellar.refresh(tx, prior.transactionId)
      : await stellar.submitSigned(tx, {
        xdr: (step.input as Obj).signedXdr, address: flow.address, kind: action ? `lending_${action}` : "bridge_deposit", flowStepId: step.id,
        pollCapMs: this.d.stellarPollCapMs ?? FLOW_STELLAR_POLL_CAP_MS,
      });
    const result = { transactionId: rec.id, hash: rec.hash, ...(rec.ledger !== undefined ? { ledger: rec.ledger } : {}) };
    if (rec.status === "succeeded") return this.updateStep(tx, step, { status: "succeeded", result, nextCheckAt: null });
    if (rec.status === "failed")
      return this.updateStep(tx, step, {
        status: "failed", result, nextCheckAt: null,
        error: { code: "stellar_tx_failed", message: "the Stellar transaction failed", details: { hash: rec.hash, resultCode: rec.resultCode, opCode: rec.opCode } },
      });
    await this.updateStep(tx, step, { result, nextCheckAt: new Date(this.d.now().getTime() + POLL_MS) });
  }

  // ---- ua_sign ----

  private async buildUa(tx: Db, flow: FlowRow, step: StepRow): Promise<void> {
    const input = step.input as Obj;
    const templar = this.templar();
    let signing: Obj;
    if (input.submitKind === "ua_create") {
      const ua = await templar.uaDerive(flow.address);
      if (ua.exists) // created meanwhile (another flow, another device): nothing to sign
        return this.updateStep(tx, step, { status: "succeeded", result: { accountId: ua.accountId, created: false }, nextCheckAt: null });
      const { message, maxAgeSec } = await new AccountService(templar, this.d.config, this.d.fetch).createMessage(flow.address);
      const margin = Math.min(REBUILD_MARGIN_SEC, Math.floor(maxAgeSec / 2));
      signing = {
        kind: "sep53_message", message, description: step.description,
        expiresAt: new Date(this.d.now().getTime() + (maxAgeSec - margin) * 1000).toISOString(),
      };
    } else {
      const accountId = accountOf(flow);
      const ep = (await templar.executionParameters(accountId, `Sep53:${flow.address}`)) as Obj | null;
      if (!ep || typeof ep.parameters !== "object" || ep.parameters === null) throw unexpected("templar", "parameters");
      const txs = [parseJsonRaw(String(input.txJson)) as NearTx];
      signing = { kind: "sep53_message", message: buildExecuteMessage(ep.parameters as ExecutionParameters, accountId, txs), description: step.description };
    }
    await this.askMessage(tx, step, signing);
  }

  private async askMessage(tx: Db, step: StepRow, signing: Obj): Promise<void> {
    const input = step.input as Obj;
    const old = (step.signing as Obj | null)?.message;
    await this.updateStep(tx, step, {
      status: "awaiting_signature", signing, nextCheckAt: null,
      ...(typeof old === "string" ? { input: { ...input, previousDigests: remember(input.previousDigests, sep53Digest(old).toString("hex")) } } : {}),
    });
  }

  /** Send (or replay) the stored payload under the step's idempotency key. */
  private async sendUa(tx: Db, flow: FlowRow, step: StepRow): Promise<void> {
    const input = step.input as Obj;
    const r = await this.templar().submit({ kind: input.submitKind, payload: input.payload }, step.idempotencyKey);
    const result = { ...(r.id ? { submissionId: r.id } : {}), outcome: r.outcome, txHashes: r.txHashes };
    if (r.outcome === "succeeded") return this.updateStep(tx, step, { status: "succeeded", result, nextCheckAt: null });
    if (r.outcome === "pending") return this.updateStep(tx, step, { result, nextCheckAt: new Date(this.d.now().getTime() + POLL_MS) });
    if (input.submitKind === "ua_create" && (await this.templar().uaDerive(flow.address)).exists)
      // The step's goal is an existing account: one created meanwhile (another flow or device) makes the refusal moot.
      return this.updateStep(tx, step, { status: "succeeded", result: { ...result, created: false }, nextCheckAt: null });
    await this.updateStep(tx, step, {
      status: "failed", result, nextCheckAt: null,
      error: {
        code: `relayer_${r.outcome}`, message: `the Templar relayer reported the submission ${r.outcome}`,
        details: { ...result, ...(r.detail ? { detail: r.detail } : {}), ...(r.rejections ? { rejections: r.rejections } : {}) },
      },
    });
  }

  // ---- intent_sign: withdrawals through HOT ----

  private async buildIntent(tx: Db, flow: FlowRow, step: StepRow): Promise<void> {
    const { templarAssetId, amount } = step.input as { templarAssetId: string; amount: string };
    const { message, deadline } = withdrawalMessage({
      accountId: accountOf(flow), address: flow.address, templarAssetId: normTemplarId(templarAssetId), amount, now: this.d.now(),
    });
    await this.askMessage(tx, step, {
      kind: "sep53_message", message, description: step.description, expiresAt: new Date(deadline.getTime() - INTENT_SIGN_MARGIN_MS).toISOString(),
    });
  }

  /** Has HOT carry out the signed withdrawal. A refusal is final only after the deadline: until then it may still happen. */
  private async sendIntent(tx: Db, flow: FlowRow, step: StepRow): Promise<void> {
    const { message, signature } = step.input as { message: string; signature: string };
    const hot = this.hot();
    let nearTx = await hot.settledTx(message);
    let refusal: string | undefined;
    if (!nearTx) {
      refusal = await hot.publish(flow.address, message, signature);
      nearTx = await hot.settledTx(message);
    }
    if (nearTx) return this.updateStep(tx, step, { status: "succeeded", result: { nearTx }, nextCheckAt: null });
    if (refusal !== undefined && Date.parse(JSON.parse(message).deadline) <= this.d.now().getTime())
      return this.updateStep(tx, step, {
        status: "failed", nextCheckAt: null, error: { code: "withdrawal_refused", message: "the bridge refused the withdrawal", details: { reason: refusal } },
      });
    if (refusal !== undefined) return this.wait(tx, step, { refusal });
    await this.updateStep(tx, step, { nextCheckAt: new Date(this.d.now().getTime() + POLL_MS) });
  }

  // ---- prepare ----

  private async prepare(tx: Db, flow: FlowRow, step: StepRow): Promise<void> {
    const input = step.input as { prepareKind: PrepareStepKind; amount: string; withCollateral?: string; templarAssetId?: string };
    const p = flow.params as FlowParams;
    const templar = this.templar();
    let raw: Obj;
    let summary: Obj = {};
    if (input.prepareKind === "hot_withdraw") {
      const assetId = byTemplar(String(input.templarAssetId))!.registryId;
      await this.assertCanReceive(tx, flow.address, assetId);
      raw = { transactions: await this.hot().hasKey(accountOf(flow), flow.address) ? [] : [{ ...registerKeyTx(flow.address), description: "Allow your Stellar key to send money from your lending account" }] };
      summary = { bridgeFee: "0", assetId };
    } else if (input.prepareKind === "bridge_withdraw") {
      raw = (await templar.withdrawPrepare({
        accountId: accountOf(flow), token: nearTokenId(String(input.templarAssetId)), amount: input.amount,
        recipientAddress: flow.address, chain: TEMPLAR_CHAIN,
      })) as Obj;
      if (!raw || typeof raw !== "object") throw unexpected("templar", "withdraw");
      for (const k of ["bridgeFee", "serviceFee", "amountAfterFees"]) if (typeof raw[k] === "string") summary[k] = raw[k];
      summary.assetId = byTemplar(String(input.templarAssetId))?.registryId; // what the fees are in
    } else {
      const body: Obj = {
        marketContract: p.marketId, accountId: accountOf(flow),
        publicKey: `ed25519:${base58Encode(StrKey.decodeEd25519PublicKey(flow.address))}`,
      };
      if (input.prepareKind === "borrow") {
        body.borrowAmount = input.amount;
        if (input.withCollateral) Object.assign(body, { collateralAmount: input.withCollateral, collateralToken: tokenConfig(p.collateralAsset!) });
      } else if (input.prepareKind === "repay") {
        Object.assign(body, { repayAmount: input.amount, borrowToken: tokenConfig(p.borrowAsset!) });
      } else if (input.prepareKind === "collateral_deposit") {
        Object.assign(body, { amount: input.amount, collateralToken: tokenConfig(p.collateralAsset!) });
      } else {
        body.amount = input.amount;
      }
      raw = await templar.prepare(input.prepareKind, body);
      if (raw.simulation) summary = { simulation: raw.simulation };
    }
    if (!Array.isArray(raw.transactions)) throw unexpected("templar", "transactions");
    const txs = (raw.transactions as Obj[]).map((t, i) => {
      if (!t || typeof t !== "object" || (t.chain !== undefined && t.chain !== "near")) throw unexpected("templar", `transactions[${i}].chain`);
      if (typeof t.receiverId !== "string" || !Array.isArray(t.actions)) throw unexpected("templar", `transactions[${i}]`);
      return t;
    });
    const n = txs.length;
    const now = this.d.now();
    if (n) {
      // Make room after this step. Positions are unique per flow, so shift through negatives in two statements.
      await tx.update(flowSteps).set({ position: sql`-(${flowSteps.position} + ${n})`, updatedAt: now })
        .where(and(eq(flowSteps.flowId, flow.id), gt(flowSteps.position, step.position)));
      await tx.update(flowSteps).set({ position: sql`-${flowSteps.position}` })
        .where(and(eq(flowSteps.flowId, flow.id), lt(flowSteps.position, 0)));
      await tx.insert(flowSteps).values(txs.map((t, i) => ({
        flowId: flow.id, position: step.position + 1 + i, kind: "ua_sign",
        description: typeof t.description === "string" && t.description ? t.description : step.description,
        // Raw JSON text: big integers in args survive storage byte-exact (see parseJsonRaw).
        input: { submitKind: "ua_execute", txJson: JSON.stringify({ receiverId: t.receiverId, actions: t.actions }) },
        status: "pending" as const, idempotencyKey: `${flow.id}:${step.id}:${i}`, createdAt: now, updatedAt: now,
      })));
    }
    await this.updateStep(tx, step, { status: "succeeded", result: { transactions: n, ...summary }, nextCheckAt: null });
  }

  // ---- waits ----

  private async waitDeposit(tx: Db, flow: FlowRow, step: StepRow): Promise<void> {
    const input = step.input as Obj;
    const sent = await this.before(tx, step, "stellar_tx");
    const si = (sent?.input ?? {}) as Obj;
    if (si.via === "hot") return this.waitHotDeposit(tx, flow, step, String((sent!.result as Obj).hash));
    if (typeof si.depositAddress !== "string" || !si.baseline) throw new AppError(500, "flow_corrupt", "wait_deposit has no preceding deposit");
    const counts = await this.depositCounts(accountOf(flow), si.depositAddress, input.templarAssetId, input.amount);
    if (counts.completed > si.baseline.completed) return this.updateStep(tx, step, { status: "succeeded", result: { credited: true }, nextCheckAt: null });
    if (counts.failed > si.baseline.failed)
      return this.updateStep(tx, step, { status: "failed", nextCheckAt: null, error: { code: "deposit_failed", message: "the bridge reported the deposit as failed" } });
    await this.wait(tx, step);
  }

  /** The money is already at the bridge, so no answer of HOT's ends the flow: it is asked again until it credits. */
  private async waitHotDeposit(tx: Db, flow: FlowRow, step: StepRow, hash: string): Promise<void> {
    try {
      await this.hot().credit(hash, accountOf(flow));
    } catch (e) {
      if (!(e instanceof AppError) || e.code !== "provider_rejected") throw e;
      return this.wait(tx, step, { lastError: { ...errJson(e), at: this.d.now().toISOString() } });
    }
    await this.updateStep(tx, step, { status: "succeeded", result: { credited: true }, nextCheckAt: null });
  }

  /** Done only when HOT's contract on Stellar says the withdrawal was paid. */
  private async waitPayout(tx: Db, flow: FlowRow, step: StepRow): Promise<void> {
    const nearTx = ((await this.before(tx, step, "intent_sign"))?.result as Obj | null)?.nearTx;
    if (typeof nearTx !== "string") throw new AppError(500, "flow_corrupt", "wait_payout has no preceding withdrawal");
    const hot = this.hot();
    const known = (step.result as Obj | null)?.withdrawalId;
    const withdrawalId = typeof known === "string" ? known : await hot.withdrawalId(nearTx);
    if (!withdrawalId) return this.wait(tx, step);
    if (await hot.isPaid(this.stellar(), withdrawalId))
      return this.updateStep(tx, step, { status: "succeeded", result: { withdrawalId }, nextCheckAt: null });
    const held = await hot.requestPayout(flow.address).catch((e) => {
      if (e instanceof AppError && e.code === "provider_rejected") return e.message; // nothing listed yet, or just paid
      throw e;
    });
    await this.wait(tx, step, { withdrawalId, ...(held ? { held } : {}) });
  }

  private async waitWithdraw(tx: Db, step: StepRow): Promise<void> {
    // The hash must come from a ua_sign expanded by THIS withdrawal's prepare, never an earlier step's.
    const prep = await this.before(tx, step, "prepare");
    const sent = await this.before(tx, step, "ua_sign");
    if (!prep || Number((prep.result as Obj | null)?.transactions ?? 0) === 0 || !sent || sent.position < prep.position)
      return this.updateStep(tx, step, { status: "failed", nextCheckAt: null, error: { code: "withdrawal_not_prepared", message: "the bridge returned no withdrawal transaction to sign" } });
    const hashes = ((sent?.result ?? {}) as Obj).txHashes;
    const hash = Array.isArray(hashes) ? hashes[hashes.length - 1] : undefined;
    if (typeof hash !== "string")
      return this.updateStep(tx, step, { status: "failed", nextCheckAt: null, error: { code: "withdrawal_hash_missing", message: "the relayer reported no transaction hash for the withdrawal" } });
    const r = (await this.templar().withdrawStatus({ withdrawalHash: hash })) as Obj | null;
    const status = typeof r?.status === "string" ? r.status : undefined;
    if (!status) throw unexpected("templar", "status");
    const result = { withdrawalHash: hash, bridgeStatus: status, ...(typeof r!.transferTxHash === "string" ? { transferTxHash: r!.transferTxHash } : {}) };
    if (status === "COMPLETED") return this.updateStep(tx, step, { status: "succeeded", result, nextCheckAt: null });
    if (status === "FAILED" || status === "REJECTED" || status === "RETURNED")
      return this.updateStep(tx, step, {
        status: "failed", result, nextCheckAt: null,
        error: { code: "withdraw_failed", message: `the bridge reported the withdrawal ${status.toLowerCase()}`, details: { status } },
      });
    await this.wait(tx, step, result);
  }
}
