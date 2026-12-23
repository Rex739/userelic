import { and, eq, inArray } from "drizzle-orm";
import { Asset, Operation, StrKey, Transaction } from "@stellar/stellar-sdk";
import type { xdr } from "@stellar/stellar-sdk";
import { fromUnits, toUnits } from "../amounts.ts";
import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { transactions, users } from "../db/schema.ts";
import { conflict } from "../errors.ts";
import type { Asset as RegistryAsset } from "../registry/service.ts";
import type { StellarClient } from "../stellar/client.ts";

/** Transactions recorded with this kind are successful-or-pending payments of the one-off wallet setup fee. */
export const SETUP_FEE_KIND = "setup_fee";

type User = typeof users.$inferSelect;
export interface SetupFeeView { amount: string; decimals: number; status: "due" | "paid" | "none" }

const payments = (db: Db, address: string) => db.select().from(transactions).where(and(
  eq(transactions.address, address), eq(transactions.kind, SETUP_FEE_KIND), inArray(transactions.status, ["submitted", "succeeded"])));

/** Only users whose account the platform paid to open owe the fee, and only while a fee address is configured. */
const owes = (config: Config, u: User | undefined) =>
  !!config.setupFeeAddress && config.setupFeeUnits > 0n && !!u?.fundedAt && BigInt(u.fundingStroops ?? "0") > 0n;

export async function setupFeeView(db: Db, config: Config, u: User): Promise<SetupFeeView> {
  const paid = (await payments(db, u.address)).some((t) => t.status === "succeeded");
  const status = paid ? "paid" : owes(config, u) ? "due" : "none";
  return { amount: status === "due" ? config.setupFeeUnits.toString() : "0", decimals: 7, status };
}

/**
 * The payment to add before this address's first buy, or undefined when nothing is owed. A payment still waiting for
 * confirmation is a 409, so a user is never asked to pay twice. When the fee address cannot receive USDC the fee is
 * skipped: a mistake in our setup must not stop users from buying.
 */
export async function setupFeeDue(db: Db, config: Config, stellar: StellarClient, address: string, usdc: RegistryAsset | undefined): Promise<bigint | undefined> {
  if (!config.setupFeeAddress || !usdc?.issuer) return undefined;
  const [user] = await db.select().from(users).where(eq(users.address, address)).limit(1);
  if (!owes(config, user)) return undefined;
  for (const t of await payments(db, address)) {
    const { status } = await stellar.refresh(db, t.id);
    if (status === "succeeded") return undefined;
    // Our payments are valid for 5 minutes; past that, one that is still unseen can no longer be applied.
    if (status === "submitted" && Date.now() - t.createdAt.getTime() < 10 * 60_000)
      throw conflict("setup_fee_pending", "the wallet setup fee is being confirmed; try again in a few seconds");
  }
  const line = (await stellar.getAccount(config.setupFeeAddress)).balances.find((b) => b.assetId === usdc.id);
  return line?.authorized ? config.setupFeeUnits : undefined;
}

export const setupFeeOp = (config: Config, usdc: RegistryAsset): xdr.Operation =>
  Operation.payment({ destination: config.setupFeeAddress!, asset: new Asset(usdc.code, usdc.issuer!), amount: fromUnits(config.setupFeeUnits, 7) });

/** True for exactly what we build: an optional trustline followed by the full fee paid to the fee address. */
export function isSetupFeeTx(tx: Transaction, config: Config, usdc: RegistryAsset | undefined): boolean {
  const ops = tx.operations;
  const pay = ops.at(-1);
  if (!config.setupFeeAddress || !usdc?.issuer || pay?.type !== "payment" || ops.length > 2) return false;
  if (ops.length === 2 && ops[0]!.type !== "changeTrust") return false;
  return StrKey.isValidEd25519PublicKey(pay.destination) && pay.destination === config.setupFeeAddress &&
    pay.asset.getCode() === usdc.code && pay.asset.getIssuer() === usdc.issuer && !ops.some((o) => o.source) &&
    toUnits(pay.amount, 7) >= config.setupFeeUnits;
}
