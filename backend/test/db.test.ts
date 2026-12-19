import { test } from "node:test";
import assert from "node:assert/strict";
import { flows, flowSteps, transactions } from "../src/db/schema.ts";
import { testDb } from "./helpers.ts";

test("migrations apply and enforce idempotency keys", async () => {
  const db = await testDb();
  const [f] = await db.insert(flows).values({ address: "G1", type: "borrow", params: {}, status: "active", currentStep: 0 }).returning();
  await db.insert(flowSteps).values({ flowId: f.id, position: 0, kind: "stellar_tx", status: "pending", idempotencyKey: "k1" });
  await assert.rejects(db.insert(flowSteps).values({ flowId: f.id, position: 1, kind: "stellar_tx", status: "pending", idempotencyKey: "k1" }));
  await assert.rejects(db.insert(flowSteps).values({ flowId: f.id, position: 0, kind: "stellar_tx", status: "pending", idempotencyKey: "k2" }));
});

test("transactions.xdr_hash and hash are unique", async () => {
  const db = await testDb();
  const row = { address: "G1", chain: "stellar", kind: "swap", status: "submitted", result: {} } as const;
  await db.insert(transactions).values({ ...row, xdrHash: "x1", hash: "h1" });
  await assert.rejects(db.insert(transactions).values({ ...row, xdrHash: "x1", hash: "h2" }));
  await assert.rejects(db.insert(transactions).values({ ...row, xdrHash: "x2", hash: "h1" }));
  await db.insert(transactions).values({ ...row });
  await db.insert(transactions).values({ ...row }); // nulls do not collide
});
