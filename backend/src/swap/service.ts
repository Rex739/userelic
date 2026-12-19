import { eq } from "drizzle-orm";
import { Account, Asset, Operation, Transaction, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { quotes } from "../db/schema.ts";
import { parseAmount } from "../amounts.ts";
import { AppError, badRequest, conflict, notFound } from "../errors.ts";
import { assertAddress } from "../http.ts";
import { registry } from "../registry/service.ts";
import type { SoroswapClient, SoroswapQuote } from "../providers/soroswap.ts";
import type { StellarClient, TxRecord } from "../stellar/client.ts";
import { PASSPHRASE } from "../stellar/client.ts";

const SLIPPAGE_BPS = 100;
const QUOTE_TTL_MS = 30_000;

export interface QuoteView {
  quoteId: string;
  provider: "soroswap";
  network: string;
  assetId: string;
  side: "buy" | "sell";
  amountIn: string;
  amountOut: string;
  minOut: string;
  decimalsIn: number;
  decimalsOut: number;
  priceImpactPct: string;
  fees: { platformBps: number; networkFeeEstimate: "variable" };
  route: { protocol: string; path: string[]; percent: string }[];
  risk: { level: "low" | "medium" | "high"; reasons: string[] };
  expiresAt: string;
  status: "quoted";
}

export interface SigningRequest { kind: "stellar_tx"; xdr: string; networkPassphrase: string; description: string }
export interface BuildView {
  quoteId: string;
  signing: SigningRequest[];
  steps: ("change_trust" | "swap")[];
  expiresAt: string;
}
export interface BalanceView { assetId: string; code: string; balance: string; decimals: number }
export interface SubmitView { transaction: TxRecord; balances?: BalanceView[] }

const EXTRA_OP_FEE = 100;

export class SwapService {
  config: Config;
  soroswap: SoroswapClient;
  stellar: StellarClient | undefined; // only build/submit need it; quoting does not
  now: () => Date;
  constructor(config: Config, soroswap: SoroswapClient, stellar: StellarClient | undefined, now: () => Date) {
    this.config = config;
    this.soroswap = soroswap;
    this.stellar = stellar;
    this.now = now;
  }

  private requireStellar(): StellarClient {
    if (!this.stellar) throw new AppError(503, "provider_not_configured", "stellar client is not configured");
    return this.stellar;
  }

  private async getQuote(db: Db, quoteId: string) {
    // A non-uuid id can never match; avoid a database cast error.
    const found = /^[0-9a-f-]{36}$/i.test(quoteId)
      ? (await db.select().from(quotes).where(eq(quotes.id, quoteId)).limit(1))[0] : undefined;
    if (!found) throw notFound("quote_not_found", "unknown quote", { quoteId });
    return found;
  }

  async build(db: Db, input: { quoteId: string; address: string }): Promise<BuildView> {
    assertAddress(input.address);
    const stellar = this.requireStellar();
    const row = await this.getQuote(db, input.quoteId);
    if (this.now().getTime() > row.expiresAt.getTime())
      throw conflict("quote_expired", "quote has expired; request a new one", { quoteId: row.id });

    const account = await stellar.getAccount(input.address);
    if (!account.exists) throw badRequest("account_not_found", "account does not exist on this network");

    // The asset received needs a trustline when it is a classic asset.
    const asset = await registry.get(db, row.assetId);
    const out = row.side === "buy" ? asset : await registry.usdc(db, this.config);
    let needTrust: Asset | undefined;
    if (out && out.kind === "classic" && out.issuer) {
      const line = account.balances.find((b) => b.assetId === out.id);
      if (line) {
        if (!line.authorized)
          throw conflict("issuer_authorization_required", "the issuer has not authorized this trustline", { assetId: out.id });
      } else {
        if ((await stellar.getIssuerFlags(out.issuer)).authRequired)
          throw conflict("issuer_authorization_required", "the issuer must authorize a trustline before it can be added", { assetId: out.id });
        needTrust = new Asset(out.code, out.issuer);
      }
    }

    const built = await this.soroswap.build({ raw: row.raw } as SoroswapQuote, input.address);
    const passphrase = PASSPHRASE[this.config.network];
    let swapTx;
    try {
      swapTx = TransactionBuilder.fromXDR(built.xdr, passphrase);
    } catch {
      throw new AppError(502, "provider_unavailable", "soroswap returned an unexpected response", { provider: "soroswap" });
    }
    if (!(swapTx instanceof Transaction))
      throw new AppError(502, "provider_unavailable", "soroswap returned an unexpected response", { provider: "soroswap" });
    // The provider builds the transaction for whatever account it is told; never hand the user one for another source.
    if (swapTx.source !== input.address)
      throw new AppError(502, "provider_unavailable", "soroswap returned a transaction for a different source account",
        { provider: "soroswap", reason: "source_mismatch" });

    const view = (signing: SigningRequest[], steps: BuildView["steps"]): BuildView =>
      ({ quoteId: row.id, signing, steps, expiresAt: row.expiresAt.toISOString() });
    const sign = (tx: Transaction, description: string): SigningRequest =>
      ({ kind: "stellar_tx", xdr: tx.toXDR(), networkPassphrase: passphrase, description });
    if (!needTrust) return view([sign(swapTx, "Swap")], ["swap"]);

    const trustOp = Operation.changeTrust({ asset: needTrust });
    if (swapTx.operations[0]?.type === "invokeHostFunction") {
      // Soroban transactions allow one operation: send the trustline first (using the swap's
      // sequence number), then the swap one sequence number later.
      const trustBuilder = new TransactionBuilder(new Account(swapTx.source, (BigInt(swapTx.sequence) - 1n).toString()), {
        fee: String(EXTRA_OP_FEE), networkPassphrase: passphrase,
        ...(swapTx.timeBounds ? { timebounds: swapTx.timeBounds } : {}),
      }).addOperation(trustOp);
      const trustTx = (swapTx.timeBounds ? trustBuilder : trustBuilder.setTimeout(300)).build();
      const env = swapTx.toEnvelope();
      (env.value as any).tx.seqNum = BigInt(swapTx.sequence) + 1n;
      const next = new Transaction(env, passphrase);
      return view([
        sign(trustTx, `Add trustline for ${needTrust.code}`),
        sign(next, "Swap"),
      ], ["change_trust", "swap"]);
    }
    // Classic transaction: prepend the op, keeping total fee plus the extra op's base fee.
    const n = swapTx.operations.length + 1;
    const merged = TransactionBuilder.cloneFrom(swapTx, { fee: String(Math.ceil((Number(swapTx.fee) + EXTRA_OP_FEE) / n)) })
      .addOperationAt(trustOp, 0).build();
    return view([sign(merged, `Add trustline for ${needTrust.code} and swap`)], ["change_trust", "swap"]);
  }

  /** The standalone trustline transaction of a two-signing build is recorded as change_trust; everything else is the swap. */
  private kindOf(signedXdr: string): "swap" | "change_trust" {
    try {
      const tx = TransactionBuilder.fromXDR(signedXdr, PASSPHRASE[this.config.network]);
      if (tx instanceof Transaction && tx.operations.length === 1 && tx.operations[0]!.type === "changeTrust") return "change_trust";
    } catch { /* submitSigned rejects a malformed envelope with the proper error */ }
    return "swap";
  }

  async submit(db: Db, input: { quoteId: string; address: string; signedXdr: string }): Promise<SubmitView> {
    assertAddress(input.address);
    const stellar = this.requireStellar();
    const row = await this.getQuote(db, input.quoteId);
    const transaction = await stellar.submitSigned(db, {
      xdr: input.signedXdr, address: input.address, kind: this.kindOf(input.signedXdr), quoteId: row.id,
    });
    if (transaction.status !== "succeeded") return { transaction };
    try {
      const acct = await stellar.getAccount(input.address);
      const balances: BalanceView[] = acct.balances.map((b) => ({ assetId: b.assetId, code: b.code, balance: b.balance.toString(), decimals: b.decimals }));
      // Horizon only knows classic assets; a Soroban token's balance is read from its contract. If that read fails the
      // token is left out (unknown), never shown as zero.
      const asset = await registry.get(db, row.assetId);
      if (asset.kind === "soroban") {
        const bal = await stellar.getTokenBalance(asset.contractId, input.address).catch(() => undefined);
        if (bal !== undefined) balances.push({ assetId: asset.id, code: asset.code, balance: bal.toString(), decimals: asset.decimals });
      }
      return { transaction, balances };
    } catch {
      return { transaction }; // the swap landed; a balance read failure must not mask that
    }
  }

  async quote(db: Db, input: { assetId: string; side: "buy" | "sell"; amount: string; address?: string }): Promise<QuoteView> {
    // Validate everything locally before touching a provider.
    const amount = parseAmount(input.amount);
    if (input.side !== "buy" && input.side !== "sell") throw badRequest("invalid_side", "side must be buy or sell");
    if (input.address !== undefined) assertAddress(input.address);
    const asset = await registry.get(db, input.assetId);
    const usdc = await registry.usdc(db, this.config);
    if (!usdc) throw badRequest("usdc_unavailable", "no USDC asset in the registry for this network");
    if (usdc.id === asset.id) throw badRequest("invalid_pair", "cannot swap USDC against itself");

    const [inAsset, outAsset] = input.side === "buy" ? [usdc, asset] : [asset, usdc];
    const q = await this.soroswap.quote({
      assetIn: inAsset.contractId, assetOut: outAsset.contractId, amount, slippageBps: SLIPPAGE_BPS,
    });

    const impact = Number(q.priceImpactPct);
    const reasons: string[] = [];
    let level: "low" | "medium" | "high" = "low";
    // A non-numeric impact means we cannot bound the price: treat it as the worst case.
    if (!Number.isFinite(impact) || impact > 3) { level = "high"; reasons.push("price_impact"); }
    else if (impact > 1) { level = "medium"; reasons.push("price_impact"); }
    if (q.amountOut === 0n) reasons.push("thin_liquidity");

    const fees = { platformBps: q.platformFeeBps ?? 0, networkFeeEstimate: "variable" as const };
    const expiresAt = new Date(this.now().getTime() + QUOTE_TTL_MS);
    const [row] = await db.insert(quotes).values({
      provider: "soroswap", side: input.side, assetId: asset.id,
      amountIn: q.amountIn.toString(), amountOut: q.amountOut.toString(), minOut: q.minOut.toString(),
      priceImpactPct: q.priceImpactPct, fees, raw: q.raw as object, expiresAt,
    }).returning({ id: quotes.id });

    return {
      quoteId: row.id, provider: "soroswap", network: this.config.network, assetId: asset.id, side: input.side,
      amountIn: q.amountIn.toString(), amountOut: q.amountOut.toString(), minOut: q.minOut.toString(),
      decimalsIn: inAsset.decimals, decimalsOut: outAsset.decimals,
      priceImpactPct: q.priceImpactPct, fees, route: q.route, risk: { level, reasons },
      expiresAt: expiresAt.toISOString(), status: "quoted",
    };
  }
}
