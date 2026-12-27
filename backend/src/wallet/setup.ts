import { and, eq, isNull } from "drizzle-orm";
import { Asset, Operation, Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { fromUnits } from "../amounts.ts";
import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { users } from "../db/schema.ts";
import { AppError, badRequest, conflict } from "../errors.ts";
import { registry } from "../registry/service.ts";
import { classicTx } from "../stellar/classic.ts";
import { PASSPHRASE } from "../stellar/client.ts";
import type { StellarClient } from "../stellar/client.ts";
import type { SigningRequest } from "../swap/service.ts";

const XLM = 10_000_000n;
/** XLM a wallet keeps: the network's locked minimum for a few assets, plus fees. Also the smallest first deposit. */
export const KEEP_XLM = 5n * XLM;
/** Always left free for fees on top of what the network locks, however many assets the wallet holds. */
const FEE_ROOM = 2n * XLM;
const TRUSTLINE_RESERVE = XLM / 2n;
const MIN_CONVERT = XLM;
/** The rate a large conversion is compared with. */
const RATE_SAMPLE = 10n * XLM;
const SLIPPAGE_BPS = 100n;
const MAX_IMPACT_BPS = 300n;
const BPS = 10_000n;
export const CONVERSION_KIND = "xlm_conversion";

type User = typeof users.$inferSelect;

/** What a wallet still needs before it can buy. Amounts are base units with 7 decimals. */
export interface WalletSetup {
  usdcReady: boolean;
  xlmBalance: string;
  /** XLM that stays in the wallet when `signing` is applied, before the network fee. */
  keep: string;
  /** XLM to deposit first; "0" when there is enough. */
  missing: string;
  /** Spare XLM that can become USDC; "0" when there is none. */
  convert: string;
  /** USDC expected for `convert`, and the least the signed transaction accepts. null = no fair price right now. */
  receive: string | null;
  minReceive: string | null;
  /** At most one transaction; empty when there is nothing to do. */
  signing: SigningRequest[];
}

/**
 * Notices an account its owner opened by sending XLM to it. Users whose account the platform is opening are left to the
 * funding worker. A network problem leaves the stored state as it is: it must never block a login.
 */
export async function recognizeDeposit(db: Db, stellar: StellarClient | undefined, user: User, now: Date): Promise<User> {
  if (user.fundedAt || user.fundingHash || !stellar) return user;
  try {
    if (!(await stellar.getAccount(user.address)).exists) return user;
  } catch (e) {
    if (e instanceof AppError) return user;
    throw e;
  }
  const [row] = await db.update(users).set({ fundedAt: now, fundingStroops: "0" })
    .where(and(eq(users.id, user.id), isNull(users.fundedAt), isNull(users.fundingHash))).returning();
  return row ?? user;
}

async function usdcAsset(db: Db, config: Config) {
  const usdc = await registry.usdc(db, config);
  if (!usdc?.issuer) throw badRequest("usdc_unavailable", "no classic USDC asset in the registry for this network");
  return { id: usdc.id, asset: new Asset(usdc.code, usdc.issuer) };
}

/** The best price for `amount`, or undefined when there is none or the amount is too large for the market. */
async function fairPrice(stellar: StellarClient, usdc: Asset, amount: bigint) {
  const [best, sample] = await Promise.all([amount, RATE_SAMPLE].map((a) => stellar.bestPath(Asset.native(), usdc, a)));
  if (!best || !sample) return undefined;
  const atSampleRate = (sample.receive * amount) / RATE_SAMPLE;
  return best.receive * BPS >= atSampleRate * (BPS - MAX_IMPACT_BPS) ? best : undefined;
}

/** One transaction that turns on USDC, if needed, and converts the XLM the wallet does not need. */
export async function buildWalletSetup(db: Db, config: Config, stellar: StellarClient, user: User): Promise<WalletSetup> {
  const usdc = await usdcAsset(db, config);
  const account = await stellar.getAccount(user.address);
  if (!account.exists) throw conflict("wallet_not_active", "the wallet is not open on the network yet; send XLM to it first");
  const balance = account.balances.find((b) => b.code === "XLM" && !b.issuer)?.balance ?? 0n;
  const usdcReady = account.balances.some((b) => b.assetId === usdc.id);
  const platformPaid = BigInt(user.fundingStroops ?? "0") > 0n;
  const missing = !usdcReady && !platformPaid && balance < KEEP_XLM ? KEEP_XLM - balance : 0n;

  const free = account.spendableXlm - (usdcReady ? 0n : TRUSTLINE_RESERVE) - FEE_ROOM;
  const spare = balance - KEEP_XLM < free ? balance - KEEP_XLM : free;
  const convert = spare >= MIN_CONVERT ? spare : 0n;
  const price = convert > 0n ? await fairPrice(stellar, usdc.asset, convert) : undefined;
  const minReceive = price && (price.receive * (BPS - SLIPPAGE_BPS)) / BPS;

  const ops = [];
  if (!usdcReady && missing === 0n) ops.push(Operation.changeTrust({ asset: usdc.asset }));
  if (price && minReceive)
    ops.push(Operation.pathPaymentStrictSend({
      sendAsset: Asset.native(), sendAmount: fromUnits(convert, 7), destination: user.address,
      destAsset: usdc.asset, destMin: fromUnits(minReceive, 7), path: price.path,
    }));
  const networkPassphrase = PASSPHRASE[config.network];
  const description = [
    ...(usdcReady ? [] : ["Allow this wallet to hold USDC"]),
    ...(price && minReceive ? [`Convert ${fromUnits(convert, 7)} XLM to at least ${fromUnits(minReceive, 7)} USDC`] : []),
  ].join(". ");
  return {
    usdcReady, xlmBalance: balance.toString(), keep: (balance - (price ? convert : 0n)).toString(), missing: missing.toString(),
    convert: convert.toString(), receive: price?.receive.toString() ?? null, minReceive: minReceive?.toString() ?? null,
    signing: ops.length ? [{ kind: "stellar_tx", xdr: classicTx(user.address, account.sequence, networkPassphrase, ops).toXDR(), networkPassphrase, description }] : [],
  };
}

/** Submits the signed setup. Anything but USDC being turned on and XLM converted into the user's own wallet is refused. */
export async function submitWalletSetup(db: Db, config: Config, stellar: StellarClient, address: string, signedXdr: string) {
  const { asset } = await usdcAsset(db, config);
  let tx;
  try {
    tx = TransactionBuilder.fromXDR(signedXdr, PASSPHRASE[config.network]);
  } catch {
    throw badRequest("invalid_xdr", "could not parse transaction envelope");
  }
  const kinds = tx instanceof Transaction ? tx.operations.map((op) => {
    if (op.source) return "other";
    if (op.type === "changeTrust" && op.line instanceof Asset && op.line.equals(asset)) return "trust";
    if (op.type === "pathPaymentStrictSend" && op.sendAsset.isNative() && op.destAsset.equals(asset) && op.destination === address) return "convert";
    return "other";
  }).join() : "other";
  if (!["trust", "convert", "trust,convert"].includes(kinds))
    throw badRequest("unexpected_transaction", "expected the signed wallet setup transaction");
  return stellar.submitSigned(db, { xdr: signedXdr, address, kind: kinds === "trust" ? "change_trust" : CONVERSION_KIND });
}
