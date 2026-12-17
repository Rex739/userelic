import { pgTable, text, integer, jsonb, timestamp, uuid, unique } from "drizzle-orm/pg-core";

export type RouteName = "buy" | "sell" | "borrow_templar" | "borrow_blend" | "redeem";
export type RouteState = "live" | "unverified" | "disabled";
export interface RouteEvidence { hash: string; network: string; at: string }
export type Capabilities = Record<RouteName, { state: RouteState; evidence: RouteEvidence[] }>;

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

export const assets = pgTable("assets", {
  id: text("id").primaryKey(), // canonical id
  code: text("code").notNull(),
  issuer: text("issuer"),
  contractId: text("contract_id").notNull(),
  decimals: integer("decimals").notNull(),
  kind: text("kind", { enum: ["classic", "soroban"] }).notNull(),
  provider: text("provider").notNull(),
  exposure: text("exposure").notNull(),
  minBuy: text("min_buy"),
  notes: text("notes").notNull().default(""),
  capabilities: jsonb("capabilities").$type<Capabilities>().notNull().default({} as Capabilities),
  updatedAt: updatedAt(),
});

export const quotes = pgTable("quotes", {
  id: uuid("id").primaryKey().defaultRandom(),
  provider: text("provider").notNull(),
  side: text("side", { enum: ["buy", "sell"] }).notNull(),
  assetId: text("asset_id").notNull(),
  amountIn: text("amount_in").notNull(),
  amountOut: text("amount_out").notNull(),
  minOut: text("min_out").notNull(),
  priceImpactPct: text("price_impact_pct").notNull(),
  fees: jsonb("fees").notNull().default({}),
  raw: jsonb("raw"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

export const flows = pgTable("flows", {
  id: uuid("id").primaryKey().defaultRandom(),
  address: text("address").notNull(),
  type: text("type", { enum: ["deposit", "borrow", "repay", "withdraw", "account"] }).notNull(),
  marketId: text("market_id"),
  params: jsonb("params").notNull().default({}),
  status: text("status", { enum: ["active", "succeeded", "failed"] }).notNull(),
  currentStep: integer("current_step").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const flowSteps = pgTable("flow_steps", {
  id: uuid("id").primaryKey().defaultRandom(),
  flowId: uuid("flow_id").notNull().references(() => flows.id),
  position: integer("position").notNull(),
  kind: text("kind").notNull(),
  description: text("description").notNull().default(""),
  // Private step state (plan inputs, signed payloads awaiting submission); never returned by the API.
  input: jsonb("input").notNull().default({}),
  status: text("status", { enum: ["pending", "awaiting_signature", "submitted", "succeeded", "failed"] }).notNull(),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  signing: jsonb("signing"),
  result: jsonb("result"),
  error: jsonb("error"),
  nextCheckAt: timestamp("next_check_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [unique("flow_steps_flow_id_position_unique").on(t.flowId, t.position)]);

export const transactions = pgTable("transactions", {
  id: uuid("id").primaryKey().defaultRandom(),
  address: text("address").notNull(),
  chain: text("chain", { enum: ["stellar", "near"] }).notNull(),
  kind: text("kind").notNull(), // swap | bridge_deposit | lending | ...
  hash: text("hash").unique(),
  xdrHash: text("xdr_hash").unique(), // sha256 of signed envelope XDR
  status: text("status", { enum: ["submitted", "succeeded", "failed"] }).notNull(),
  quoteId: uuid("quote_id").references(() => quotes.id),
  flowStepId: uuid("flow_step_id").references(() => flowSteps.id),
  result: jsonb("result").notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
