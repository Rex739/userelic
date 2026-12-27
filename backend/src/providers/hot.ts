/*
 * HOT bridge between Stellar and NEAR Intents, where Templar lending accounts hold their assets. It carries the
 * assets Templar's own bridge does not list. Checked against mainnet on 2026-12-26 (reads and simulations only):
 *  - API: https://mpc.hex-api.app/openapi.json. HOT credits deposits and pays out withdrawals itself, and pays the fees.
 *  - Encodings: github.com/hot-dao/omni-sdk @ ead5c13, src/utils.ts and src/bridge-stellar/index.ts.
 *  - Stellar tx 58d9a350... deposits to a Templar account with the receiver `depositReceiver` computes.
 */
import { createHash, randomBytes, randomInt } from "node:crypto";
import { Address, StrKey, nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import type { xdr } from "@stellar/stellar-sdk";
import type { Config } from "../config.ts";
import { AppError } from "../errors.ts";
import { fetchJson } from "../http.ts";
import type { FetchLike } from "../http.ts";
import type { StellarClient } from "../stellar/client.ts";
import { base58Encode, sep53Digest } from "../templar/sep53.ts";
import type { NearTx } from "../templar/sep53.ts";

const API = "https://mpc.hex-api.app";
const STELLAR_CHAIN = 1100; // HOT's number for Stellar
const INTENTS = "intents.near";
const OMNI = "v2_1.omni.hot.tg";
/** The bridge's contract on Stellar. */
export const HOT_CONTRACT = "CCLWL5NYSV2WJQ3VBU44AMDHEVKEPA45N2QP2LL62O3JVKPGWWAQUVAG";

/**
 * The contract takes a deposit only while its timestamp is in the past but no older than about two minutes, so it is
 * dated slightly back (as HOT's SDK does) and the transaction must land soon after.
 */
const DEPOSIT_BACKDATE_SEC = 20;
export const DEPOSIT_TTL_SEC = 90;
/** How long a signed withdrawal can still be carried out. */
const INTENT_TTL_MS = 10 * 60_000;

type Obj = Record<string, any>;
const unexpected = (field: string) =>
  new AppError(502, "provider_unavailable", "hot returned an unexpected response", { provider: "hot", field });

/** The 32 bytes that make a deposit land in `accountId`'s balance on NEAR Intents. A wrong value loses the deposit. */
export const depositReceiver = (accountId: string): Buffer =>
  createHash("sha256").update(JSON.stringify({ account_id: INTENTS, msg: JSON.stringify({ receiver_id: accountId }) })).digest();

/** A Stellar account as HOT writes it: base58 of its ScVal. */
const encodeStellar = (address: string) => base58Encode(Address.fromString(address).toScVal().toXDR());
const nearKey = (address: string) => `ed25519:${base58Encode(StrKey.decodeEd25519PublicKey(address))}`;

/** Arguments of the contract's `deposit`. The timestamp is also the deposit's id, so its low digits are random. */
export function depositArgs(d: { from: string; accountId: string; contractId: string; amount: bigint; now: Date }): xdr.ScVal[] {
  const id = BigInt(d.now.getTime() - DEPOSIT_BACKDATE_SEC * 1000) * 10n ** 9n + BigInt(randomInt(1_000_000_000));
  return [
    Address.fromString(d.from).toScVal(), nativeToScVal(d.amount, { type: "u128" }), Address.fromString(d.contractId).toScVal(),
    nativeToScVal(depositReceiver(d.accountId), { type: "bytes" }), nativeToScVal(id, { type: "u128" }),
  ];
}

/** Lets the user's Stellar key sign for the lending account's balance on NEAR Intents. Needed once per account. */
export const registerKeyTx = (address: string): NearTx => ({
  receiverId: INTENTS,
  actions: [{ type: "FunctionCall", methodName: "add_public_key", args: { public_key: nearKey(address) }, gas: "5000000000000", deposit: "1" }],
});

/** The message a user signs to send `amount` from the lending account to their own Stellar address. */
export function withdrawalMessage(w: { accountId: string; address: string; templarAssetId: string; amount: string; now: Date }): { message: string; deadline: Date } {
  const prefix = `nep245:${OMNI}:`;
  if (!w.templarAssetId.startsWith(prefix)) throw unexpected("asset id");
  const deadline = new Date(w.now.getTime() + INTENT_TTL_MS);
  return {
    deadline,
    message: JSON.stringify({
      signer_id: w.accountId, verifying_contract: INTENTS, deadline: deadline.toISOString(), nonce: randomBytes(32).toString("base64"),
      intents: [{
        intent: "mt_withdraw", token: OMNI, receiver_id: OMNI, token_ids: [w.templarAssetId.slice(prefix.length)],
        amounts: [w.amount], memo: encodeStellar(w.address),
      }],
    }),
  };
}

export class HotBridge {
  private readonly config: Config;
  private readonly fetch: FetchLike;
  constructor(config: Config, fetchFn: FetchLike) {
    this.config = config;
    this.fetch = fetchFn;
  }

  private async post(provider: string, url: string, body: object): Promise<Obj> {
    const r = await fetchJson(this.fetch, provider, url,
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, { timeoutMs: 30_000 });
    if (!r || typeof r !== "object") throw unexpected("body");
    return r as Obj;
  }
  private near(method: string, params: object) {
    return this.post("near", this.config.nearRpcUrl, { jsonrpc: "2.0", id: "userelic", method, params });
  }
  private async solver(method: string, params: object): Promise<Obj> {
    const r = await this.post("hot", `${API}/intents/solver`, { jsonrpc: "2.0", id: 1, method, params: [params] });
    if (!r.result || typeof r.result !== "object") throw unexpected("result");
    return r.result;
  }

  /** Has HOT credit a deposit. Safe to repeat: a deposit is credited once. Rejects while HOT cannot see it yet. */
  async credit(txHash: string, accountId: string): Promise<void> {
    const r = await this.post("hot", `${API}/relay/deposit`, { tx: txHash, chain: STELLAR_CHAIN, intent_account: accountId });
    if (r.status !== "credited" && r.status !== "already_credited") throw unexpected("status");
  }

  /** May the user's Stellar key sign for this account on NEAR Intents? */
  async hasKey(accountId: string, address: string): Promise<boolean> {
    const r = await this.near("query", {
      request_type: "call_function", finality: "final", account_id: INTENTS, method_name: "has_public_key",
      args_base64: Buffer.from(JSON.stringify({ account_id: accountId, public_key: nearKey(address) })).toString("base64"),
    });
    const value = Array.isArray(r.result?.result) ? Buffer.from(r.result.result).toString("utf8") : undefined;
    if (value !== "true" && value !== "false") throw unexpected("has_public_key");
    return value === "true";
  }

  /** The NEAR transaction that carried out a signed message, or undefined when none has yet. */
  async settledTx(message: string): Promise<string | undefined> {
    const r = await this.solver("get_status", { intent_hash: base58Encode(sep53Digest(message)) });
    if (r.status !== "SETTLED") return undefined;
    if (typeof r.data?.hash !== "string") throw unexpected("hash");
    return r.data.hash;
  }

  /** Has HOT carry out a signed withdrawal. Safe to repeat. Returns why it was refused, if it was. */
  async publish(address: string, message: string, signature: string): Promise<string | undefined> {
    const r = await this.solver("publish_intents", {
      signed_datas: [{ standard: "sep53", payload: message, public_key: nearKey(address), signature }], quote_hashes: [],
    });
    if (r.status === "OK") return undefined;
    if (r.status !== "FAILED") throw unexpected("status");
    return typeof r.reason === "string" ? r.reason : "refused";
  }

  /** The bridge's id of the withdrawal made by a NEAR transaction; undefined while the transaction is not final. */
  async withdrawalId(nearTx: string): Promise<string | undefined> {
    const r = await this.near("EXPERIMENTAL_tx_status", { tx_hash: nearTx, sender_account_id: INTENTS, wait_until: "NONE" });
    for (const receipt of r.result?.receipts_outcome ?? [])
      for (const log of receipt?.outcome?.logs ?? []) {
        const id = /"memo":"(\d+)"/.exec(String(log))?.[1];
        if (id) return id;
      }
    return undefined;
  }

  async isPaid(stellar: StellarClient, id: string): Promise<boolean> {
    return scValToNative(await stellar.simulateRead(HOT_CONTRACT, "is_executed", [nativeToScVal(BigInt(id), { type: "u128" })])) === true;
  }

  /** Has HOT pay out what is waiting for this address. Safe to repeat. Returns what holds it up, if anything does. */
  async requestPayout(address: string): Promise<string | undefined> {
    const r = await this.post("hot", `${API}/relay/withdraw`, { chain_id: STELLAR_CHAIN, receiver: encodeStellar(address) });
    return typeof r.detail === "string" ? r.detail : undefined;
  }
}
