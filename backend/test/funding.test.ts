import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk";
import { eq } from "drizzle-orm";
import { loadConfig } from "../src/config.ts";
import { transactions, users } from "../src/db/schema.ts";
import { AccountFunder } from "../src/funding/service.ts";
import { StellarClient } from "../src/stellar/client.ts";
import { testConfig, testDb } from "./helpers.ts";

const funderKey = Keypair.random();
const db = await testDb();

/** A tiny ledger: accounts, and createAccount transactions applied (or not) when sent. */
async function world(o: { signups?: number; xlm?: string; limit?: number } = {}) {
  await db.delete(users);
  await db.delete(transactions);
  const w = {
    clock: Date.now(), accounts: new Set<string>(), sent: [] as any[], results: new Map<string, string>(),
    mode: "apply" as "apply" | "fail" | "lose" | "hide", xlm: o.xlm ?? "1000.0000000", logs: [] as string[],
    onFunderRead: async () => {}, // runs after the users were checked, before the batch is stored and sent
  };
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    if (req.method === "GET") {
      const id = req.url.split("/accounts/")[1]!;
      if (id === funderKey.publicKey()) await w.onFunderRead();
      if (id !== funderKey.publicKey() && !w.accounts.has(id)) return Response.json({}, { status: 404 });
      return Response.json({ id, sequence: String(100 + w.sent.length), subentry_count: 0, balances: [{ asset_type: "native", balance: w.xlm }] });
    }
    const { method, params }: any = await req.json();
    if (method === "sendTransaction") {
      const tx: any = TransactionBuilder.fromXDR(params.transaction, Networks.TESTNET);
      w.sent.push(tx);
      const hash = Buffer.from(tx.hash()).toString("hex");
      if (w.mode === "apply" || w.mode === "hide") for (const op of tx.operations) w.accounts.add(op.destination);
      if (w.mode === "apply") w.results.set(hash, "SUCCESS");
      if (w.mode === "fail") w.results.set(hash, "FAILED");
      return Response.json({ result: { status: "PENDING" } });
    }
    return Response.json({ result: { status: w.results.get(params.hash) ?? "NOT_FOUND", ledger: 1 } });
  }) as typeof fetch;
  const addresses = Array.from({ length: o.signups ?? 1 }, () => Keypair.random().publicKey());
  if (addresses.length) await db.insert(users).values(addresses.map((address) => ({ privyUserId: `did:privy:${address}`, walletId: address, address })));
  const config = { ...testConfig, accountFundingDailyLimit: o.limit ?? 50 };
  const funder = new AccountFunder(config, funderKey.secret(), new StellarClient(config, fetchFn, { pollIntervalMs: 0 }),
    () => new Date(w.clock), (m) => w.logs.push(m));
  const rows = () => db.select().from(users);
  return { w, funder, addresses, rows };
}

test("all waiting users are opened in one platform-signed transaction, once", async () => {
  const { w, funder, addresses, rows } = await world({ signups: 3 });
  for (let i = 0; i < 4; i++) await funder.run(db);
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0].source, funderKey.publicKey());
  assert.deepEqual(w.sent[0].operations.map((o: any) => [o.type, o.startingBalance]), Array(3).fill(["createAccount", "2.5000000"]));
  assert.deepEqual(new Set(w.sent[0].operations.map((o: any) => o.destination)), new Set(addresses));
  assert.ok((await rows()).every((u) => u.fundedAt && u.fundingStroops === "25000000"));
  w.accounts.clear(); // users who empty and close their accounts are not paid again
  await funder.run(db);
  assert.equal(w.sent.length, 1);
});

test("an account someone else already opened costs nothing", async () => {
  const { w, funder, addresses, rows } = await world();
  w.accounts.add(addresses[0]!);
  await funder.run(db);
  assert.equal(w.sent.length, 0);
  const [u] = await rows();
  assert.ok(u!.fundedAt);
  assert.equal(u!.fundingStroops, "0");
});

test("a user who opens their own account while a batch is prepared stays self-funded; the others are opened next", async () => {
  const { w, funder, addresses, rows } = await world({ signups: 2 });
  w.onFunderRead = async () => {
    w.onFunderRead = async () => {};
    w.accounts.add(addresses[0]!);
    await db.update(users).set({ fundedAt: new Date(w.clock), fundingStroops: "0" }).where(eq(users.address, addresses[0]!));
  };
  for (let i = 0; i < 4; i++) await funder.run(db);
  assert.deepEqual(w.sent.map((t) => t.operations.map((o: any) => o.destination)), [[addresses[1]]]);
  const paid = Object.fromEntries((await rows()).map((u) => [u.address, [!!u.fundedAt, u.fundingStroops]]));
  assert.deepEqual(paid, { [addresses[0]!]: [true, "0"], [addresses[1]!]: [true, "25000000"] });
});

test("a pending transaction blocks new ones; if it expires unseen the user is retried", async () => {
  const { w, funder, rows } = await world();
  w.mode = "lose";
  await funder.run(db);
  await funder.run(db);
  assert.equal(w.sent.length, 1);
  w.clock += 6 * 60_000;
  w.mode = "apply";
  await funder.run(db);
  await funder.run(db);
  assert.equal(w.sent.length, 2);
  assert.ok((await rows())[0]!.fundedAt);
});

test("a transaction that landed but was never reported is recognised from the ledger, not paid again", async () => {
  const { w, funder, rows } = await world();
  w.mode = "hide";
  await funder.run(db);
  w.clock += 6 * 60_000;
  await funder.run(db);
  assert.equal(w.sent.length, 1);
  const [u] = await rows();
  assert.ok(u!.fundedAt);
  assert.equal(u!.fundingStroops, "25000000");
});

test("a failed transaction is logged and retried after a pause", async () => {
  const { w, funder, rows } = await world();
  w.mode = "fail";
  for (let i = 0; i < 3; i++) await funder.run(db);
  assert.equal(w.sent.length, 1);
  assert.deepEqual(w.logs, ["account funding transaction failed"]);
  w.mode = "apply";
  w.clock += 61_000;
  await funder.run(db);
  await funder.run(db);
  assert.equal(w.sent.length, 2);
  assert.ok((await rows())[0]!.fundedAt);
});

test("the daily limit holds back the rest until 24 hours pass", async () => {
  const { w, funder, rows } = await world({ signups: 3, limit: 2 });
  for (let i = 0; i < 3; i++) { await funder.run(db); w.clock += 61_000; }
  assert.equal((await rows()).filter((u) => u.fundedAt).length, 2);
  assert.ok(w.logs.some((l) => l.startsWith("daily account funding limit")));
  w.clock += 86_400_000;
  await funder.run(db);
  await funder.run(db);
  assert.equal((await rows()).filter((u) => u.fundedAt).length, 3);
});

test("a funder short of XLM sends nothing and says so", async () => {
  const { w, funder } = await world({ xlm: "3.4000000" }); // 2.5 to send + 1 reserve needed
  await funder.run(db);
  assert.equal(w.sent.length, 0);
  assert.ok(w.logs[0]!.startsWith("funder account is short of XLM"));
});

test("a funder that cannot pay is stalled until it is topped up; users can open their own account meanwhile", async () => {
  const { w, funder, addresses, rows } = await world({ signups: 2, xlm: "0.0000000" });
  assert.equal(funder.stalled, false);
  await funder.run(db);
  assert.equal(funder.stalled, true);
  await funder.run(db); // paused: nothing new is known
  assert.equal(funder.stalled, true);
  w.accounts.add(addresses[0]!); // sent their own XLM
  w.xlm = "1000.0000000";
  w.clock += 61_000;
  await funder.run(db);
  await funder.run(db);
  assert.equal(funder.stalled, false);
  const paid = Object.fromEntries((await rows()).map((u) => [u.address, [!!u.fundedAt, u.fundingStroops]]));
  assert.deepEqual(paid, { [addresses[0]!]: [true, "0"], [addresses[1]!]: [true, "25000000"] });
});

test("the daily limit also stalls the funder, and it recovers when nobody is waiting", async () => {
  const { w, funder } = await world({ limit: 0 });
  await funder.run(db);
  assert.equal(funder.stalled, true);
  await db.delete(users);
  w.clock += 61_000;
  await funder.run(db);
  assert.equal(funder.stalled, false);
});

test("funding settings are validated and a bad key is never echoed", () => {
  const env = { NETWORK: "testnet", DATABASE_URL: "postgres://x" };
  assert.equal(loadConfig(env).accountFundingStroops, 25_000_000n);
  assert.equal(loadConfig({ ...env, FUNDER_SECRET_KEY: funderKey.secret() }).funderSecretKey, funderKey.secret());
  assert.throws(() => loadConfig({ ...env, FUNDER_SECRET_KEY: "SBADKEY" }), (e: Error) => /FUNDER_SECRET_KEY/.test(e.message) && !e.message.includes("SBADKEY"));
  for (const v of ["0.5", "100", "x"]) assert.throws(() => loadConfig({ ...env, ACCOUNT_FUNDING_XLM: v }), /ACCOUNT_FUNDING_XLM/);
  assert.throws(() => loadConfig({ ...env, ACCOUNT_FUNDING_DAILY_LIMIT: "-1" }), /DAILY_LIMIT/);
});
