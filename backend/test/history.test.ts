import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import { portfolioSnapshots, users } from "../src/db/schema.ts";
import { AppError } from "../src/errors.ts";
import { PortfolioHistory, knownValue, portfolioHistory } from "../src/portfolio/history.ts";
import type { PortfolioView } from "../src/portfolio/service.ts";
import type { PrivyClient } from "../src/providers/privy.ts";
import { testApp, testDb } from "./helpers.ts";

const HOUR = 3_600_000, T0 = Date.parse("2026-12-27T12:00:00Z");
const view = (over: { netUsd?: string | null; status?: string; known?: boolean; loans?: null; amount?: null } = {}) => ({
  holdings: [{ assetId: "a", known: over.known ?? true, amount: over.amount === null ? null : "1" }],
  valuation: { items: over.amount === null ? [] : [{ assetId: "a", valuationStatus: over.status ?? "ok" }] },
  lendingPositions: over.loans === null ? null : [], netWorth: { netUsd: over.netUsd === undefined ? "500" : over.netUsd },
}) as unknown as PortfolioView;

async function world(o: { users?: number } = {}) {
  const db = await testDb();
  const addresses = Array.from({ length: o.users ?? 1 }, () => Keypair.random().publicKey());
  await db.insert(users).values(addresses.map((address, i) => ({
    privyUserId: address, walletId: address, address, fundedAt: new Date(T0), createdAt: new Date(T0 + i) })));
  const w = { clock: T0, reads: [] as string[], answer: async (_address: string): Promise<PortfolioView> => view() };
  const history = new PortfolioHistory({ get: async (_db, address) => { w.reads.push(address); return w.answer(address); } }, () => new Date(w.clock));
  const rows = () => db.select().from(portfolioSnapshots);
  return { db, w, history, addresses, rows };
}

test("each open wallet is recorded in turn, then again only after 6 hours", async () => {
  const { db, w, history, addresses, rows } = await world({ users: 2 });
  await db.insert(users).values({ privyUserId: "new", walletId: "new", address: Keypair.random().publicKey() }); // not open yet
  for (let i = 0; i < 4; i++) await history.run(db);
  assert.deepEqual(w.reads, addresses);
  w.clock += 6 * HOUR + 1;
  await history.run(db);
  assert.equal(w.reads.length, 3);
  assert.deepEqual((await rows()).map((r) => r.value), ["500", "500", "500"]);
});

test("a value that is not fully known is never recorded; others go first and it is tried again later", async () => {
  const { db, w, history, addresses, rows } = await world({ users: 2 });
  w.answer = async (a) => { if (a === addresses[0]) throw new Error("down"); return view(); };
  for (let i = 0; i < 3; i++) await history.run(db);
  assert.deepEqual(w.reads, addresses);
  assert.deepEqual((await rows()).map((r) => r.address), [addresses[1]]);
  w.answer = async () => view();
  w.clock += HOUR / 2;
  await history.run(db);
  assert.equal((await rows()).length, 2);
});

test("unknown parts make the whole value unknown, except assets we never count", () => {
  assert.equal(knownValue(view()), "500");
  assert.equal(knownValue(view({ netUsd: "-3" })), "-3");
  assert.equal(knownValue(view({ status: "unavailable", known: false })), "500"); // XLM and the like
  for (const over of [{ status: "stale" }, { status: "unavailable" }, { amount: null }, { netUsd: null }, { loans: null }])
    assert.equal(knownValue(view(over)), undefined, JSON.stringify(over));
});

test("ranges are cut by time; long ones keep the last value of each day", async () => {
  const { db, addresses: [address] } = await world();
  const at = (iso: string, value: string) => ({ address: address!, at: new Date(iso), value });
  await db.insert(portfolioSnapshots).values([
    at("2026-12-26T18:00:00Z", "4"), at("2025-01-01T00:00:00Z", "1"), at("2026-12-10T00:00:00Z", "2"), at("2026-12-26T06:00:00Z", "3"), at("2026-12-27T06:00:00Z", "5"),
    { ...at("2026-12-27T06:00:00Z", "99"), address: "someone else" },
  ]);
  const values = async (r: "week" | "month" | "year" | "all") => (await portfolioHistory(db, address!, r, new Date(T0))).points.map((p) => p.value);
  assert.deepEqual(await values("week"), ["3", "4", "5"]);
  assert.deepEqual(await values("month"), ["2", "3", "4", "5"]);
  assert.deepEqual(await values("year"), ["2", "4", "5"]);
  assert.deepEqual(await values("all"), ["1", "2", "4", "5"]);
});

test("only the owner can read it", async () => {
  const { db, addresses: [address] } = await world();
  await db.insert(portfolioSnapshots).values({ address: address!, at: new Date(T0 - HOUR), value: "7" });
  const privy = { authenticate: async (h?: string) => {
    if (!h) throw new AppError(401, "unauthorized", "no token");
    return h;
  } } as unknown as PrivyClient;
  const app = await testApp({ db, now: () => new Date(T0), clients: { privy } });
  const get = (url: string, authorization?: string) => app.inject({ url: `/v1/me/portfolio/history${url}`, headers: authorization ? { authorization } : {} });
  assert.deepEqual((await get("", address)).json(), { points: [{ at: "2026-12-27T11:00:00.000Z", value: "7" }], valueDecimals: 7 });
  assert.equal((await get("")).statusCode, 401);
  assert.equal((await get("", "stranger")).json().error.code, "user_not_found");
  assert.equal((await get("?range=decade", address)).statusCode, 400);
});
