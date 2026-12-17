import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import type { Config } from "../src/config.ts";
import { AppError } from "../src/errors.ts";
import { TemplarClient } from "../src/providers/templar.ts";
import {
  base58Encode, buildCreatePayload, buildExecuteMessage, buildExecutePayload, powBits, sep53Digest, solvePow, ZERO_SALT,
} from "../src/templar/sep53.ts";
import type { ExecutionParameters, NearTx, UaConfig } from "../src/templar/sep53.ts";
import { AccountService } from "../src/templar/account.ts";
import { fakeFetch, testApp, testConfig } from "./helpers.ts";

const fx = (n: string) => JSON.parse(readFileSync(new URL(`./fixtures/templar/${n}.json`, import.meta.url), "utf8"));
const B = "https://api.templarfi.org/v1";
const NEAR_RPC = "https://rpc.mainnet.near.org";
const cfg: Config = { ...testConfig, network: "mainnet", templarApiKey: "tk_test" };
const b64 = (s: string) => Buffer.from(s).toString("base64");

// ---- golden vector: Templar-Protocol/contracts@44811bbbe1e7ddd63e5f6118a74f02ce565160d7
// universal-account/src/execute_args.rs:591 (parse_all_formats_with_chain_id, case sep53)
const GOLDEN_ENVELOPE = String.raw`{"Sep53":{"key":"GBTSG6JQJN3FF443PWHWHRRSJOEX3INJ364HHI345S4HSUREQTHA5BRD","message":"{\"version\":\"1\",\"parameters\":{\"block_height\":\"12345\",\"index\":\"1\",\"nonce\":\"44\",\"name\":\"Templar Universal Account\",\"version\":\"1.2.1\",\"chain_id\":\"398\",\"verifying_contract\":\"my-universal-account.near\",\"salt\":\"2vkBPYckQRiVSZ6mEDWAtpK8k9thWMc6MwnKQTR1zFuq\"},\"payload\":[{\"receiver_id\":\"token.near\",\"actions\":[{\"FunctionCall\":{\"function_name\":\"ft_transfer\",\"arguments\":\"eyJyZWNlaXZlcl9pZCI6InJlY2VpdmVyLm5lYXIiLCJhbW91bnQiOiIxMDAifQ==\",\"amount\":\"1\",\"gas\":\"30000000000000\"}}]}]}","signature":"ed25519:2XKrCfu8WufagnqSmMzycQugR453fq9nPGFeuxs4oVB8b3WJPRt8e6FrtKk1VvdMSsCVWNj29HGpwatUAhzM4E2U"}}`;
const GOLDEN = JSON.parse(GOLDEN_ENVELOPE).Sep53 as { key: string; message: string; signature: string };
const GOLDEN_PARAMS: ExecutionParameters = {
  block_height: "12345", index: "1", nonce: "44", name: "Templar Universal Account", version: "1.2.1",
  chain_id: "398", verifying_contract: "my-universal-account.near", salt: "2vkBPYckQRiVSZ6mEDWAtpK8k9thWMc6MwnKQTR1zFuq",
};
const GOLDEN_TXS: NearTx[] = [{
  receiverId: "token.near",
  actions: [{ type: "FunctionCall", methodName: "ft_transfer", args: { receiver_id: "receiver.near", amount: "100" }, gas: "30000000000000", deposit: "1" }],
}];
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const base58Decode = (s: string) => {
  let n = 0n;
  for (const ch of s) n = n * 58n + BigInt(B58.indexOf(ch));
  const hex = n.toString(16);
  return Buffer.from(hex.length % 2 ? `0${hex}` : hex, "hex");
};
const goldenSigBase64 = base58Decode(GOLDEN.signature.slice("ed25519:".length)).toString("base64");

test("golden: buildExecuteMessage reproduces the contract's signed sep53 message byte-for-byte", () => {
  assert.equal(buildExecuteMessage(GOLDEN_PARAMS, "my-universal-account.near", GOLDEN_TXS), GOLDEN.message);
});

test("golden: the contract's signature verifies over sep53Digest(message) with the G key", () => {
  const sig = Buffer.from(goldenSigBase64, "base64");
  assert.equal(sig.length, 64);
  assert.equal(Keypair.fromPublicKey(GOLDEN.key).verify(sep53Digest(GOLDEN.message), sig), true);
});

test("golden: buildExecutePayload is base64 of the contract's ExecuteArgs envelope, byte-for-byte", () => {
  const payload = buildExecutePayload(GOLDEN.key, GOLDEN.message, goldenSigBase64);
  assert.equal(Buffer.from(payload, "base64").toString("utf8"), GOLDEN_ENVELOPE);
});

test("sep53Digest = sha256('Stellar Signed Message:\\n' + message); a wallet signature over it verifies", () => {
  const kp = Keypair.random(); // stand-in wallet
  const message = '{"hello":"wörld"}';
  const digest = sep53Digest(message);
  assert.deepEqual(digest, createHash("sha256").update(Buffer.from(`Stellar Signed Message:\n${message}`, "utf8")).digest());
  const sig = Buffer.from(kp.sign(digest));
  assert.equal(kp.verify(digest, sig), true);
  const env = JSON.parse(Buffer.from(buildExecutePayload(kp.publicKey(), message, sig.toString("base64")), "base64").toString("utf8"));
  assert.deepEqual(Object.keys(env), ["Sep53"]);
  assert.deepEqual(Object.keys(env.Sep53), ["key", "message", "signature"]);
  assert.equal(env.Sep53.key, kp.publicKey());
  assert.equal(env.Sep53.message, message);
  assert.equal(env.Sep53.signature, `ed25519:${base58Encode(sig)}`);
});

test("buildExecutePayload refuses a signature that does not verify, or is not 64 bytes", () => {
  const kp = Keypair.random();
  const other = Keypair.random();
  const sig = Buffer.from(other.sign(sep53Digest("m"))).toString("base64");
  for (const bad of [sig, Buffer.alloc(63).toString("base64"), "not base64!!"])
    assert.throws(() => buildExecutePayload(kp.publicKey(), "m", bad), (e: AppError) => e.status === 400 && e.code === "invalid_signature");
});

const TWO_ACTIONS: NearTx[] = [{
  receiverId: "v2_1.omni.hot.tg",
  actions: [
    { type: "FunctionCall", methodName: "mt_transfer_call", args: { receiver_id: "m.v1.tmplr.near", amount: "100", msg: "{\"Supply\":{}}" }, gas: "100000000000000", deposit: "1" },
    { type: "Transfer", deposit: "2500" },
  ],
}];

test("buildExecuteMessage: versioned message for a two-action fixture (byte-exact)", () => {
  const p = fx("execution-parameters").parameters as ExecutionParameters;
  const argsB64 = b64('{"receiver_id":"m.v1.tmplr.near","amount":"100","msg":"{\\"Supply\\":{}}"}');
  const expected =
    '{"version":"1","parameters":{"block_height":"221720612","index":"0","nonce":"3","name":"Templar Universal Account","version":"1.2.1","chain_id":"397","verifying_contract":"9bcb082caf66.user0.tmplr.near","salt":"4mTsCPGgejru7GpqnpQGYywNAeP7vqkbvnw9qMAzW6Zo"},' +
    `"payload":[{"receiver_id":"v2_1.omni.hot.tg","actions":[{"FunctionCall":{"function_name":"mt_transfer_call","arguments":"${argsB64}","amount":"1","gas":"100000000000000"}},{"Transfer":{"amount":"2500"}}]}]}`;
  assert.equal(buildExecuteMessage(p, "9bcb082caf66.user0.tmplr.near", TWO_ACTIONS), expected);
});

test("buildExecuteMessage: legacy key (three parameters) signs {parameters, account_id, payload}", () => {
  const legacy = { block_height: "174191790", index: "0", nonce: "9" };
  const argsB64 = b64('{"receiver_id":"m.v1.tmplr.near","amount":"100","msg":"{\\"Supply\\":{}}"}');
  const expected =
    '{"parameters":{"block_height":"174191790","index":"0","nonce":"9"},"account_id":"b5a5dd68dfda.user0.tmplr.near",' +
    `"payload":[{"receiver_id":"v2_1.omni.hot.tg","actions":[{"FunctionCall":{"function_name":"mt_transfer_call","arguments":"${argsB64}","amount":"1","gas":"100000000000000"}},{"Transfer":{"amount":"2500"}}]}]}`;
  assert.equal(buildExecuteMessage(legacy, "b5a5dd68dfda.user0.tmplr.near", TWO_ACTIONS), expected);
});

test("buildExecuteMessage rejects a verifying_contract that is not the account, and malformed actions", () => {
  const p = fx("execution-parameters").parameters as ExecutionParameters;
  assert.throws(() => buildExecuteMessage(p, "someone-else.near", TWO_ACTIONS), AppError);
  const bad: NearTx[][] = [
    [{ receiverId: "x.near", actions: [{ type: "FunctionCall", gas: "1", deposit: "0" } as never] }],
    [{ receiverId: "x.near", actions: [{ type: "Transfer", deposit: "1.5" }] }],
    [{ receiverId: "x.near", actions: [{ type: "Stake", deposit: "1" } as never] }],
  ];
  for (const txs of bad) assert.throws(() => buildExecuteMessage(p, "9bcb082caf66.user0.tmplr.near", txs), AppError);
});

// ---- proof of work (service/relayer/src/route/universal_account/pow.rs) ----

test("powBits matches the relayer's own vectors (create.rs parse_* tests)", () => {
  // Ed25519Raw key, block_hash 1111..., pow_nonce "4" was the first nonce reaching 2 bits.
  const t = "ed25519:73B9bxzgHd7xskqX4Q2qGUZgY563JdrFwit12AYr8A2M,11111111111111111111111111111111";
  assert.deepEqual([0, 1, 2, 3, 4].map((n) => powBits(t, String(n))), [0, 0, 0, 0, 2]);
});

test("solvePow finds a nonce with >= difficulty leading zero bits (difficulty 8)", async () => {
  const target = `${Keypair.random().publicKey()},11111111111111111111111111111111`;
  const nonce = await solvePow(target, 8);
  assert.match(nonce, /^[0-9]+$/);
  assert.ok(powBits(target, nonce) >= 8);
});

test("solvePow is capped and throws a clear AppError past the cap", async () => {
  await assert.rejects(solvePow("x,y", 20, { maxIterations: 10 }), (e: AppError) => e instanceof AppError && e.code === "pow_exhausted");
  await assert.rejects(solvePow("x,y", 21), (e: AppError) => e instanceof AppError && e.code === "provider_unavailable");
});

const UA: UaConfig = fx("ua-config");
const BLOCK = "9fu4SxXiTpHH2VsmB2ZKejjtkyrUMY8BMjpS18JsCEfv";

test("ZERO_SALT is base58(keccak256(borsh((0u64, 0u64)))) as fixed by the contract", () => {
  // Derived offline: keccak-256 of 16 zero bytes (borsh of two zero u64s), base58-encoded (lib.rs:301-305).
  assert.equal(ZERO_SALT, "HTgbogYfkCZVd8UTYPj914t6gbfdvQbuXP31ZojHiwNs");
});

test("buildCreatePayload: versioned zero-parameter message with pow over '<G>,<block_hash>'", async () => {
  const kp = Keypair.random();
  const { message } = await buildCreatePayload({ ...UA, pow_difficulty: 6 }, kp.publicKey(), BLOCK);
  const m = JSON.parse(message);
  const nonce = m.payload.pow_nonce as string;
  assert.equal(message,
    '{"version":"1","parameters":{"block_height":"0","index":"0","nonce":"0","name":"Templar Universal Account","version":"1.2.1",' +
    `"chain_id":"397","verifying_contract":"user0.tmplr.near","salt":"${ZERO_SALT}"},` +
    `"payload":{"pow_nonce":"${nonce}","key":{"Sep53":"${kp.publicKey()}"},"block_hash":"${BLOCK}"}}`);
  assert.ok(powBits(`${kp.publicKey()},${BLOCK}`, nonce) >= 6);
  // The wallet signs it like any SEP-53 message; the ua_create payload is the same envelope.
  const sig = Buffer.from(kp.sign(sep53Digest(message))).toString("base64");
  const env = JSON.parse(Buffer.from(buildExecutePayload(kp.publicKey(), message, sig), "base64").toString());
  assert.equal(env.Sep53.message, message);
});

test("buildCreatePayload rejects a block hash that is not base58 of 32 bytes", async () => {
  await assert.rejects(buildCreatePayload(UA, Keypair.random().publicKey(), "0OIl"), AppError);
});

// ---- AccountService + route ----

const G = "GB7XCTZULCHNLI2TX3P7V2DWEUJZ5QG2JRGFD6M37JOOATNECNRCWTRK";
const ACCT = "9bcb082caf66.user0.tmplr.near";
const routes = (exists: boolean) => ({
  [`GET ${B}/relay/universal-account`]: () => fx("ua-derive"),
  [`GET ${B}/relay/accounts/${ACCT}/universal-account`]: () =>
    exists ? fx("ua-state") : new Response(JSON.stringify({ title: "not found" }), { status: 404 }),
  [`GET ${B}/relay/universal-account/config`]: () => ({ ...fx("ua-config"), pow_difficulty: 6 }),
  [`POST ${NEAR_RPC}/`]: () => ({ jsonrpc: "2.0", id: "userelic", result: { header: { hash: BLOCK, height: 1 } } }),
});

test("AccountService.ensure: existing account returns no signing step", async () => {
  const ff = fakeFetch(routes(true));
  const svc = new AccountService(new TemplarClient(cfg, ff), cfg, ff);
  assert.deepEqual(await svc.ensure(undefined as never, G), { accountId: ACCT, exists: true });
  assert.equal(ff.calls.some((r) => r.url.startsWith(NEAR_RPC)), false);
});

test("AccountService.ensure: missing account returns one sep53_message create step", async () => {
  const ff = fakeFetch(routes(false));
  const svc = new AccountService(new TemplarClient(cfg, ff), cfg, ff);
  const r = await svc.ensure(undefined as never, G);
  assert.equal(r.accountId, ACCT);
  assert.equal(r.exists, false);
  assert.equal(r.signing?.length, 1);
  const step = r.signing![0]!;
  assert.equal(step.kind, "sep53_message");
  assert.equal(typeof step.description, "string");
  const m = JSON.parse(step.message);
  assert.deepEqual(m.payload.key, { Sep53: G });
  assert.equal(m.payload.block_hash, BLOCK);
  assert.equal(m.parameters.verifying_contract, "user0.tmplr.near");
  assert.ok(powBits(`${G},${BLOCK}`, m.payload.pow_nonce) >= 6);
  assert.equal("flowId" in r, false);
  const rpc = ff.calls.find((c) => c.url.startsWith(NEAR_RPC))!;
  assert.deepEqual(await rpc.json(), { jsonrpc: "2.0", id: "userelic", method: "block", params: { finality: "final" } });
});

const app = (routes: Parameters<typeof fakeFetch>[0], withKey = true) => {
  const ff = fakeFetch(routes);
  const config = withKey ? cfg : { ...cfg, templarApiKey: undefined };
  return { ff, app: testApp({ config, fetch: ff, clients: withKey ? { templar: new TemplarClient(config, ff) } : {} }) };
};

test("POST /v1/lending/account returns the create signing step for a new account", async () => {
  const { app: a } = app(routes(false));
  const res = await (await a).inject({ method: "POST", url: "/v1/lending/account", payload: { address: G } });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.accountId, ACCT);
  assert.equal(body.exists, false);
  assert.equal(body.signing[0].kind, "sep53_message");
});

test("POST /v1/lending/account for an existing account", async () => {
  const { app: a } = app(routes(true));
  const res = await (await a).inject({ method: "POST", url: "/v1/lending/account", payload: { address: G } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { accountId: ACCT, exists: true });
});

test("POST /v1/lending/account: malformed or contract address is 400 invalid_address with no provider call", async () => {
  for (const address of ["GNOTANADDRESS", "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75"]) {
    const { ff, app: a } = app(routes(false));
    const res = await (await a).inject({ method: "POST", url: "/v1/lending/account", payload: { address } });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.code, "invalid_address");
    assert.equal(ff.calls.length, 0);
  }
});

test("POST /v1/lending/account without a templar key is 503 provider_not_configured", async () => {
  const { ff, app: a } = app(routes(false), false);
  const res = await (await a).inject({ method: "POST", url: "/v1/lending/account", payload: { address: G } });
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().error.code, "provider_not_configured");
  assert.equal(ff.calls.length, 0);
});

test("POST /v1/lending/account is rate-limited: the 6th request within a minute is 429 rate_limited", async () => {
  const { app: a } = app(routes(true));
  const server = await a;
  for (let i = 0; i < 5; i++) {
    const ok = await server.inject({ method: "POST", url: "/v1/lending/account", payload: { address: G } });
    assert.equal(ok.statusCode, 200);
  }
  const res = await server.inject({ method: "POST", url: "/v1/lending/account", payload: { address: G } });
  assert.equal(res.statusCode, 429);
  assert.equal(res.json().error.code, "rate_limited");
  // Other routes are not limited by it.
  const markets = await server.inject({ method: "GET", url: "/v1/assets" });
  assert.notEqual(markets.statusCode, 429);
});
