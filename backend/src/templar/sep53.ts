/*
 * SEP-53 payloads for Templar universal accounts.
 *
 * Pinned from Templar-Protocol/contracts @ 44811bbbe1e7ddd63e5f6118a74f02ce565160d7 (branch dev):
 *
 * 1. Signature encoding: NOT base64. The envelope carries `"ed25519:" + base58(64-byte signature)`.
 *    universal-account/src/encoding/ed25519/signature.rs:46-50 (Display), :52-70 (FromStr), :95-102 (Serialize);
 *    prefix "ed25519:" at universal-account/src/encoding/ed25519/mod.rs:1.
 *    What is signed: sha256("Stellar Signed Message:\n" + raw message string) —
 *    universal-account/src/authentication/ed25519/sep53.rs:13 (PREFIX), :21-22 (ed25519_verify over hash_for_signing);
 *    universal-account/src/authentication/ed25519/mod.rs:56-62 (content = the raw JSON string, byte-for-byte);
 *    universal-account/src/authentication/mod.rs:197-203 (hash = sha256(MAGIC_NUMBER ++ content)).
 *    Envelope (ExecuteArgs, externally tagged, flattened form): {"Sep53":{"key":"G…","message":"<raw>","signature":"ed25519:…"}}
 *    universal-account/src/execute_args.rs:15-24, :66-72, :98-105; authentication/mod.rs:62-69 (MessageWithSignature).
 *
 * 2. FunctionCall.args encoding: base64 (standard, padded) of the JSON args bytes, under the field name `arguments`;
 *    the action is {"FunctionCall":{"function_name","arguments","amount","gas"}} (amount = yoctoNEAR string,
 *    gas = string) and Transfer is {"Transfer":{"amount"}}.
 *    universal-account/src/transaction.rs:10-13 (Transaction {receiver_id, actions}), :27-35 (FunctionCallAction,
 *    Base64VecU8), :71-88 (Action enum, externally tagged).
 *    Message shape: versioned {"version":"1","parameters":{8 fields},"payload":…} or legacy
 *    {"parameters":{block_height,index,nonce},"account_id",…,"payload"} — universal-account/src/authentication/payload.rs:5-13,
 *    :55-68; parameters field order universal-account/src/lib.rs:26-42.
 *
 * 3. ua_create message: the versioned message whose parameters are builder(chain_id).zero().verifying_contract(<executor>)
 *    .build_salt() — block_height/index/nonce "0", name "Templar Universal Account", version "1.2.1",
 *    salt = base58(keccak256(borsh((0u64, 0u64)))) — and whose payload is Pow<CreateUniversalAccount>:
 *    {"pow_nonce":"<u64>","key":{"Sep53":"G…"},"block_hash":"<base58 CryptoHash>"}.
 *    service/relayer/src/route/universal_account/create.rs:71-82 (CreateUniversalAccount, pow target "<key>,<block_hash>"),
 *    :196-221 (expected parameters + verify_pow); service/relayer/src/route/universal_account/pow.rs:9-13 (Pow, pow_nonce
 *    flattened first), :40-56 (hash = sha256(sha256(hex(sha256(target)) ++ decimal nonce)), leading zero BITS :19-30);
 *    universal-account/src/lib.rs:11, :209-218 (name/version), :301-305 (salt); key_id.rs:16 (KeyId::Sep53).
 *
 * Golden vector: universal-account/src/execute_args.rs:591 (test parse_all_formats_with_chain_id, case sep53).
 * PoW vectors: service/relayer/src/route/universal_account/create.rs:533-538 (pow_nonce "4" at difficulty 2).
 */
import { createHash } from "node:crypto";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { AppError, badRequest } from "../errors.ts";

/** The `parameters` object of an execution message, as GET …/execution-parameters returns it. */
export interface ExecutionParameters {
  block_height: string;
  index: string;
  nonce: string;
  name?: string;
  version?: string;
  chain_id?: string;
  verifying_contract?: string;
  salt?: string;
}

/** A NEAR action as Templar's lending /prepare endpoints return it (lending.yaml NEARAction). */
export interface NearAction {
  type: "FunctionCall" | "Transfer";
  methodName?: string;
  args?: Record<string, unknown>;
  gas?: string;
  deposit: string;
}
export interface NearTx { receiverId: string; actions: NearAction[] }

/** GET /relay/universal-account/config (relayer.yaml UniversalAccountConfig). */
export interface UaConfig {
  executor_id: string;
  registry_id: string;
  pow_difficulty: number;
  blockref_max_age_secs: string;
  chain_id: string;
  version_key: string;
}

const SEP53_PREFIX = "Stellar Signed Message:\n";
const SIG_PREFIX = "ed25519:";
/** Signing-domain name and version the contract fixes (lib.rs:11, :214-215). */
export const DOMAIN_NAME = "Templar Universal Account";
export const DOMAIN_VERSION = "1.2.1";
/** base58(keccak256(borsh((U64(0), U64(0))))) — the salt of every create message (lib.rs:301-305). */
export const ZERO_SALT = "HTgbogYfkCZVd8UTYPj914t6gbfdvQbuXP31ZojHiwNs";
/** Highest PoW difficulty we will mine server-side (2^20 expected hashes, cap 2^26); above this the relayer config is suspect. */
export const MAX_POW_DIFFICULTY = 20;

const U64 = /^(0|[1-9][0-9]{0,19})$/;
const U128 = /^(0|[1-9][0-9]{0,38})$/;
const ACCOUNT_ID = /^(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/;

const unexpected = (field: string) =>
  new AppError(502, "provider_unavailable", "templar returned an unexpected response", { provider: "templar", field });

// ---- encodings ----

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function base58Encode(buf: Uint8Array): string {
  let n = 0n;
  for (const b of buf) n = (n << 8n) | BigInt(b);
  let s = "";
  while (n > 0n) {
    s = B58[Number(n % 58n)] + s;
    n /= 58n;
  }
  for (const b of buf) {
    if (b !== 0) break;
    s = `1${s}`;
  }
  return s;
}

function base58Decode(s: string): Buffer | null {
  let n = 0n;
  for (const ch of s) {
    const i = B58.indexOf(ch);
    if (i < 0) return null;
    n = n * 58n + BigInt(i);
  }
  const zeros = /^1*/.exec(s)![0].length;
  let hex = n === 0n ? "" : n.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  return Buffer.concat([Buffer.alloc(zeros), Buffer.from(hex, "hex")]);
}

// ---- SEP-53 ----

/** sha256("Stellar Signed Message:\n" + message): the 32 bytes the wallet's SEP-53 sign-message call signs. */
export function sep53Digest(message: string): Buffer {
  return createHash("sha256").update(Buffer.from(SEP53_PREFIX + message, "utf8")).digest();
}

/**
 * The ua_execute / ua_create payload: base64 of the ExecuteArgs envelope
 * `{"Sep53":{"key":"G…","message":"<message>","signature":"ed25519:<base58>"}}`.
 * `signatureBase64` is what the wallet returns; it is checked against the key before anything is built, so a bad
 * signature is a 400 here rather than a relayer rejection.
 */
export function buildExecutePayload(stellarAddress: string, message: string, signatureBase64: string): string {
  const envelope = { Sep53: { key: stellarAddress, message, signature: nearSignature(stellarAddress, message, signatureBase64) } };
  return Buffer.from(JSON.stringify(envelope), "utf8").toString("base64");
}

/** A wallet's SEP-53 signature, checked and in the form NEAR contracts read (`ed25519:<base58>`). */
export function nearSignature(stellarAddress: string, message: string, signatureBase64: string): string {
  if (!StrKey.isValidEd25519PublicKey(stellarAddress))
    throw badRequest("invalid_address", "expected a Stellar G... account address");
  const sig = /^[A-Za-z0-9+/]+={0,2}$/.test(signatureBase64) ? Buffer.from(signatureBase64, "base64") : Buffer.alloc(0);
  if (sig.length !== 64 || !Keypair.fromPublicKey(stellarAddress).verify(sep53Digest(message), sig))
    throw badRequest("invalid_signature", "the signature does not verify for this address and message");
  return SIG_PREFIX + base58Encode(sig);
}

// ---- execute message ----

function toContractAction(a: NearAction, where: string): object {
  if (typeof a?.deposit !== "string" || !U128.test(a.deposit)) throw unexpected(`${where}.deposit`);
  if (a.type === "Transfer") return { Transfer: { amount: a.deposit } };
  if (a.type !== "FunctionCall") throw unexpected(`${where}.type`);
  if (typeof a.methodName !== "string" || !a.methodName) throw unexpected(`${where}.methodName`);
  if (typeof a.gas !== "string" || !U64.test(a.gas)) throw unexpected(`${where}.gas`);
  const args = a.args ?? {};
  if (typeof args !== "object" || args === null || Array.isArray(args)) throw unexpected(`${where}.args`);
  return {
    FunctionCall: {
      function_name: a.methodName,
      arguments: Buffer.from(JSON.stringify(args), "utf8").toString("base64"),
      amount: a.deposit,
      gas: a.gas,
    },
  };
}

function toContractPayload(txs: NearTx[]): object[] {
  if (!Array.isArray(txs) || txs.length === 0) throw unexpected("transactions");
  return txs.map((t, i) => {
    if (typeof t?.receiverId !== "string" || !ACCOUNT_ID.test(t.receiverId)) throw unexpected(`transactions[${i}].receiverId`);
    if (!Array.isArray(t.actions) || t.actions.length === 0) throw unexpected(`transactions[${i}].actions`);
    return { receiver_id: t.receiverId, actions: t.actions.map((a, j) => toContractAction(a, `transactions[${i}].actions[${j}]`)) };
  });
}

/**
 * The exact message string a ua_execute signs. A key whose parameters carry `verifying_contract` signs the
 * versioned message `{"version":"1","parameters":{…},"payload":[…]}`; a legacy key (only block_height, index and
 * nonce — relayer.yaml UniversalAccountExecutionParameters.legacy) signs `{"parameters","account_id","payload"}`.
 * Parameters are re-emitted in the contract's field order with the API's values unchanged.
 */
export function buildExecuteMessage(params: ExecutionParameters, accountId: string, txs: NearTx[]): string {
  for (const f of ["block_height", "index", "nonce"] as const)
    if (typeof params?.[f] !== "string" || !U64.test(params[f])) throw unexpected(`parameters.${f}`);
  const payload = toContractPayload(txs);
  const key = { block_height: params.block_height, index: params.index, nonce: params.nonce };
  if (params.verifying_contract === undefined) {
    if (params.name !== undefined || params.version !== undefined || params.chain_id !== undefined || params.salt !== undefined)
      throw unexpected("parameters");
    return JSON.stringify({ parameters: key, account_id: accountId, payload });
  }
  if (params.verifying_contract !== accountId) throw unexpected("parameters.verifying_contract");
  for (const f of ["name", "version", "salt"] as const) if (typeof params[f] !== "string") throw unexpected(`parameters.${f}`);
  if (typeof params.chain_id !== "string" || !U128.test(params.chain_id)) throw unexpected("parameters.chain_id");
  return JSON.stringify({
    version: "1",
    parameters: {
      ...key, name: params.name, version: params.version, chain_id: params.chain_id,
      verifying_contract: params.verifying_contract, salt: params.salt,
    },
    payload,
  });
}

// ---- proof of work (relayer pow.rs) ----

const sha256 = (b: string | Buffer) => createHash("sha256").update(b).digest();

function leadingZeroBits(b: Buffer): number {
  let total = 0;
  for (const x of b) {
    if (x === 0) { total += 8; continue; }
    return total + Math.clz32(x) - 24;
  }
  return total;
}

/** Leading zero bits of sha256(sha256(hex(sha256(target)) + nonce)). */
export function powBits(target: string, nonce: string): number {
  return leadingZeroBits(sha256(sha256(sha256(target).toString("hex") + nonce)));
}

/**
 * Find the smallest decimal nonce whose powBits(target, nonce) >= difficulty. Runs server-side; yields to the event
 * loop every few thousand hashes and gives up after 2^(difficulty+6) tries (miss probability ~e^-64).
 */
export async function solvePow(target: string, difficulty: number, opts: { maxIterations?: number } = {}): Promise<string> {
  if (!Number.isInteger(difficulty) || difficulty < 0 || difficulty > MAX_POW_DIFFICULTY)
    throw new AppError(502, "provider_unavailable", "templar asked for an unsupported proof-of-work difficulty",
      { provider: "templar", field: "pow_difficulty", difficulty });
  const max = opts.maxIterations ?? 2 ** (difficulty + 6);
  const prefix = sha256(target).toString("hex");
  for (let n = 0; n < max; n++) {
    if (n > 0 && n % 4096 === 0) await new Promise<void>((r) => setImmediate(r));
    if (leadingZeroBits(sha256(sha256(prefix + n))) >= difficulty) return String(n);
  }
  throw new AppError(503, "pow_exhausted", "could not find a proof-of-work nonce within the iteration cap; retry",
    { difficulty, maxIterations: max });
}

// ---- ua_create ----

/**
 * The message a new universal account's Stellar key signs to create it (submitted as kind ua_create with the same
 * envelope as buildExecutePayload). `blockRef` is a recent NEAR block hash (base58); the relayer refuses one older
 * than config.blockref_max_age_secs, so build and sign promptly.
 */
export async function buildCreatePayload(config: UaConfig, stellarAddress: string, blockRef: string): Promise<{ message: string }> {
  if (!StrKey.isValidEd25519PublicKey(stellarAddress))
    throw badRequest("invalid_address", "expected a Stellar G... account address");
  if (typeof blockRef !== "string" || base58Decode(blockRef)?.length !== 32)
    throw new AppError(502, "provider_unavailable", "near returned an unexpected block hash", { provider: "near", field: "block_hash" });
  if (typeof config?.executor_id !== "string" || !ACCOUNT_ID.test(config.executor_id)) throw unexpected("executor_id");
  if (typeof config.chain_id !== "string" || !U128.test(config.chain_id)) throw unexpected("chain_id");
  const powNonce = await solvePow(`${stellarAddress},${blockRef}`, config.pow_difficulty);
  const message = JSON.stringify({
    version: "1",
    parameters: {
      block_height: "0", index: "0", nonce: "0", name: DOMAIN_NAME, version: DOMAIN_VERSION,
      chain_id: config.chain_id, verifying_contract: config.executor_id, salt: ZERO_SALT,
    },
    payload: { pow_nonce: powNonce, key: { Sep53: stellarAddress }, block_hash: blockRef },
  });
  return { message };
}
