import { and, asc, count, eq, gt, inArray, isNotNull, isNull } from "drizzle-orm";
import { Account, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { transactions, users } from "../db/schema.ts";
import { fromUnits } from "../amounts.ts";
import { PASSPHRASE } from "../stellar/client.ts";
import type { StellarClient } from "../stellar/client.ts";

export const FUNDING_BATCH = 20;
const FEE_PER_OP = 10_000; // maximum bid in stroops; the network charges its going rate (usually 100)
const HALF_RESERVE = 5_000_000n; // 0.5 XLM per ledger entry
const TX_VALID_SEC = 60;
const GIVE_UP_MS = 5 * 60_000; // well past TX_VALID_SEC: an unseen transaction can no longer be applied
const RETRY_AFTER_FAILURE_MS = 60_000;

/**
 * Opens signed-up users' Stellar accounts with the platform's own XLM. Run from the background worker, one batch at a
 * time, so batches never compete for the funder's sequence number.
 *
 * A user cannot be paid twice: the ledger refuses `createAccount` for an account that exists, the transaction hash is
 * stored before it is sent and settled before another is built, and a user marked funded is never picked again (even
 * if they empty and close the account). Run a single server instance per funder key.
 */
export class AccountFunder {
  private readonly key: Keypair;
  private readonly amount: bigint;
  private readonly dailyLimit: number;
  private readonly passphrase: string;
  private readonly stellar: StellarClient;
  private readonly now: () => Date;
  private readonly log: (msg: string, detail?: unknown) => void;
  private pausedUntil = 0;
  /** True while the platform cannot open accounts (no XLM, daily limit, failed payment): users have to fund their own. */
  stalled = false;

  constructor(config: Config, secret: string, stellar: StellarClient, now: () => Date, log: (msg: string, detail?: unknown) => void = () => {}) {
    this.key = Keypair.fromSecret(secret);
    this.amount = config.accountFundingStroops;
    this.dailyLimit = config.accountFundingDailyLimit;
    this.passphrase = PASSPHRASE[config.network];
    this.stellar = stellar;
    this.now = now;
    this.log = log;
  }

  get address(): string { return this.key.publicKey(); }

  async run(db: Db): Promise<void> {
    if (!(await this.settle(db))) return;
    if (this.now().getTime() < this.pausedUntil) return;
    await this.fundNext(db);
  }

  private pause(msg: string, detail?: unknown): void {
    this.pausedUntil = this.now().getTime() + RETRY_AFTER_FAILURE_MS;
    this.stalled = true;
    this.log(msg, detail);
  }

  private markFunded = (db: Db, ids: string[], extra: { fundingStroops?: string } = {}) =>
    db.update(users).set({ fundedAt: this.now(), ...extra }).where(inArray(users.id, ids));
  private release = (db: Db, ids: string[]) =>
    db.update(users).set({ fundingHash: null, fundingStroops: null }).where(inArray(users.id, ids));

  /** Resolves the batch already sent, if any. False while its outcome is still open. */
  private async settle(db: Db): Promise<boolean> {
    const open = await db.select().from(users).where(and(isNull(users.fundedAt), isNotNull(users.fundingHash)));
    for (const hash of new Set(open.map((u) => u.fundingHash!))) {
      const batch = open.filter((u) => u.fundingHash === hash);
      const ids = batch.map((u) => u.id);
      const [tx] = await db.select().from(transactions).where(eq(transactions.hash, hash)).limit(1);
      if (!tx) { await this.release(db, ids); continue; } // never sent, or the network asked us to try again later
      const { status, resultCode, opCode } = await this.stellar.refresh(db, tx.id);
      if (status === "succeeded") {
        await this.markFunded(db, ids);
        this.stalled = false;
      } else if (status === "failed") {
        await this.release(db, ids);
        this.pause("account funding transaction failed", { hash, resultCode, opCode });
      } else if (this.now().getTime() - tx.createdAt.getTime() < GIVE_UP_MS) return false;
      else for (const u of batch) // expired unseen: the ledger itself says whether each account was opened
        await ((await this.stellar.getAccount(u.address)).exists ? this.markFunded(db, [u.id]) : this.release(db, [u.id]));
    }
    return true;
  }

  private async fundNext(db: Db): Promise<void> {
    const waiting = await db.select().from(users).where(and(isNull(users.fundedAt), isNull(users.fundingHash)))
      .orderBy(asc(users.createdAt)).limit(FUNDING_BATCH);
    if (!waiting.length) { this.stalled = false; return; } // nothing to pay, so nothing is known to be wrong

    const dayAgo = new Date(this.now().getTime() - 86_400_000);
    const [paid] = await db.select({ n: count() }).from(users).where(and(gt(users.fundedAt, dayAgo), isNotNull(users.fundingHash)));
    const room = this.dailyLimit - paid!.n;
    if (room <= 0) return this.pause("daily account funding limit reached; new wallets are waiting", { limit: this.dailyLimit });

    const batch: typeof waiting = [];
    for (const u of waiting) {
      if (batch.length === room) break;
      // Someone else opened it already: nothing to pay.
      if ((await this.stellar.getAccount(u.address)).exists) await this.markFunded(db, [u.id], { fundingStroops: "0" });
      else batch.push(u);
    }
    if (!batch.length) return;

    const funder = await this.stellar.getAccount(this.address);
    const xlm = funder.balances.find((b) => b.code === "XLM" && !b.issuer)?.balance ?? 0n;
    const needed = BigInt(batch.length) * (this.amount + BigInt(FEE_PER_OP)) + HALF_RESERVE * BigInt(2 + funder.subentries);
    if (xlm < needed)
      return this.pause("funder account is short of XLM; new wallets are waiting",
        { funder: this.address, balanceXlm: fromUnits(xlm, 7), neededXlm: fromUnits(needed, 7) });

    const builder = new TransactionBuilder(new Account(this.address, funder.sequence), {
      fee: String(FEE_PER_OP), networkPassphrase: this.passphrase,
    });
    for (const u of batch)
      builder.addOperation(Operation.createAccount({ destination: u.address, startingBalance: fromUnits(this.amount, 7) }));
    const tx = builder.setTimeout(TX_VALID_SEC).build();
    tx.sign(this.key);

    const claimed = await db.update(users).set({ fundingHash: Buffer.from(tx.hash()).toString("hex"), fundingStroops: this.amount.toString() })
      .where(and(inArray(users.id, batch.map((u) => u.id)), isNull(users.fundedAt), isNull(users.fundingHash))).returning({ id: users.id });
    // Someone opened their own account since the check above, so this transaction would fail: the next pass builds another.
    if (claimed.length < batch.length) return void (await this.release(db, claimed.map((u) => u.id)));
    // Do not wait here (it would hold up lending flows): the next pass settles the outcome.
    await this.stellar.submitSigned(db, { xdr: tx.toXDR(), address: this.address, kind: "account_funding", pollCapMs: 0 });
  }
}
