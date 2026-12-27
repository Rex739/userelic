import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { quotes, transactions } from "../db/schema.ts";
import { fromUnits } from "../amounts.ts";
import { AppError, badRequest } from "../errors.ts";
import { isContractId, assertAddress } from "../http.ts";
import { registry } from "../registry/service.ts";
import { usdcAssetId } from "../registry/seed.ts";
import type { StellarClient } from "../stellar/client.ts";
import { VALUE_DECIMALS, ValuationService } from "../valuation/service.ts";
import { openFlowViews } from "../flows/engine.ts";
import type { FlowView } from "../flows/engine.ts";
import type { PriceSource, Valuation, ValuationStatus } from "../valuation/service.ts";

export interface LendingPositionView {
  provider?: string; // the lender
  marketId: string;
  collateralAssetId: string;
  collateral: { amount: string; decimals: number }; // decimal-integer base units
  debtAssetId: string;
  debt: { amount: string; decimals: number };
}
/** A position with its USD value. Values are null when there is no fresh price; ltvPct is debt / collateral value. */
export interface ValuedPositionView extends LendingPositionView {
  collateralValue: string | null; // VALUE_DECIMALS
  debtValue: string | null;
  ltvPct: string | null;
  valuationStatus: ValuationStatus;
}
/**
 * Wallet plus collateral minus debt. Anything unknown makes the affected figures null, never zero: netUsd is null
 * unless every position was read and valued. `complete` is also false when a wallet holding has no fresh value.
 */
export interface NetWorthView {
  walletUsd: string;
  collateralUsd: string | null;
  debtUsd: string | null;
  netUsd: string | null;
  complete: boolean;
  valueDecimals: number;
}
export interface PositionsSource {
  positions(stellarAddress: string): Promise<LendingPositionView[]>;
  /** The lenders it reads. */
  providers?: string[];
  /** Money in the lending account that is in no market. */
  idle?(stellarAddress: string): Promise<{ assetId: string; amount: string; decimals: number }[]>;
}
/** `value` is null without a fresh price. */
export interface IdleFundsView { assetId: string; amount: string; decimals: number; value: string | null }
export type { FlowView };

export interface HoldingView {
  assetId: string;
  code: string;
  issuer?: string;
  amount: string | null; // null when the balance could not be read (balanceStatus "unavailable")
  decimals: number;
  known: boolean;
  balanceStatus: "ok" | "unavailable";
}
/**
 * ok: lendingPositions is the full list. unavailable: the source failed; lendingPositions is null (debt unknown,
 * never shown as empty). not_configured: no positions source on mainnet (no Templar key); null too.
 * unsupported_network: Templar lending is mainnet-only, so on testnet there are no positions ([]).
 */
export type PositionsStatus = "ok" | "unavailable" | "not_configured" | "unsupported_network";
export interface PortfolioView {
  address: string;
  network: string;
  holdings: HoldingView[];
  lendingPositions: ValuedPositionView[] | null;
  positionsStatus: PositionsStatus;
  /** Lenders `lendingPositions` covers. */
  positionsFrom: string[];
  positionsError?: { code: string; message: string };
  openFlows: FlowView[];
  /** Left in the lending account by an unfinished or failed action. Null when it could not be read. Not in netWorth. */
  idleFunds: IdleFundsView[] | null;
  valuation: Valuation;
  netWorth: NetWorthView;
}

export interface PortfolioDeps {
  config: Config;
  stellar: StellarClient;
  prices?: PriceSource;
  positions?: PositionsSource;
  now: () => Date;
  log?: (msg: string, err: unknown) => void;
}

/** debt / collateral as a percentage with two decimals, rounded up so risk is never understated. */
function ltvPct(debt: bigint, collateral: bigint): string | null {
  if (debt === 0n) return "0";
  if (collateral === 0n) return null;
  return fromUnits((debt * 10_000n + collateral - 1n) / collateral, 2);
}

async function valuePositions(valuer: ValuationService, positions: LendingPositionView[]): Promise<ValuedPositionView[]> {
  const { items } = await valuer.value(positions.flatMap((p) => [
    { assetId: p.collateralAssetId, amount: BigInt(p.collateral.amount), decimals: p.collateral.decimals },
    { assetId: p.debtAssetId, amount: BigInt(p.debt.amount), decimals: p.debt.decimals },
  ]));
  return positions.map((p, i) => {
    const col = items[2 * i]!, debt = items[2 * i + 1]!;
    const valuationStatus = [col, debt].find((x) => x.valuationStatus === "unavailable")?.valuationStatus
      ?? [col, debt].find((x) => x.valuationStatus === "stale")?.valuationStatus ?? "ok";
    return {
      ...p, collateralValue: col.value, debtValue: debt.value, valuationStatus,
      ltvPct: valuationStatus === "ok" ? ltvPct(BigInt(debt.value!), BigInt(col.value!)) : null,
    };
  });
}

function netWorth(wallet: Valuation, positions: ValuedPositionView[] | null): NetWorthView {
  const base = { walletUsd: wallet.totalUsd, valueDecimals: VALUE_DECIMALS };
  if (!positions || positions.some((p) => p.valuationStatus !== "ok"))
    return { ...base, collateralUsd: null, debtUsd: null, netUsd: null, complete: false };
  const sum = (f: (p: ValuedPositionView) => string | null) => positions.reduce((t, p) => t + BigInt(f(p)!), 0n);
  const collateral = sum((p) => p.collateralValue), debt = sum((p) => p.debtValue);
  return {
    ...base, collateralUsd: collateral.toString(), debtUsd: debt.toString(),
    netUsd: (BigInt(wallet.totalUsd) + collateral - debt).toString(), complete: wallet.excludedFromTotal.length === 0,
  };
}

export class PortfolioService {
  private d: PortfolioDeps;
  constructor(deps: PortfolioDeps) { this.d = deps; }

  async get(db: Db, address: string): Promise<PortfolioView> {
    assertAddress(address);
    const { stellar } = this.d;
    const assets = await registry.list(db);
    const holdings: HoldingView[] = [];
    const known = new Set<string>();

    // Classic balances (Horizon) exist only for G accounts.
    if (!isContractId(address)) {
      const acct = await stellar.getAccount(address);
      for (const b of acct.balances) {
        const a = assets.find((x) => x.id === b.assetId);
        known.add(b.assetId);
        holdings.push({
          assetId: b.assetId, code: a?.code ?? b.code, ...(a?.issuer ?? b.issuer ? { issuer: a?.issuer ?? b.issuer } : {}),
          amount: b.balance.toString(), decimals: a?.decimals ?? b.decimals, known: a !== undefined, balanceStatus: "ok",
        });
      }
    }
    const tokens = assets.filter((a) => a.kind === "soroban" && !known.has(a.id));
    // Per token: one failing balance read degrades that holding only. A failure is never read as zero.
    const bals = await Promise.allSettled(tokens.map((a) => stellar.getTokenBalance(a.contractId, address)));
    const unavailable: string[] = [];
    tokens.forEach((a, i) => {
      const r = bals[i]!;
      if (r.status === "rejected") {
        this.d.log?.(`token balance for ${a.id} failed`, r.reason);
        unavailable.push(a.id);
        holdings.push({ assetId: a.id, code: a.code, amount: null, decimals: a.decimals, known: true, balanceStatus: "unavailable" });
      } else if (r.value > 0n) {
        holdings.push({ assetId: a.id, code: a.code, amount: r.value.toString(), decimals: a.decimals, known: true, balanceStatus: "ok" });
      }
    });

    const valuer = new ValuationService(this.d.prices, this.d.now, usdcAssetId(this.d.config),
      (e) => this.d.log?.("price source failed", e));
    const valuation = await valuer.value(holdings.flatMap((h) => (h.amount === null ? [] : [{ assetId: h.assetId, amount: BigInt(h.amount), decimals: h.decimals }])));
    valuation.excludedFromTotal.push(...unavailable);
    const [{ lendingPositions, ...positions }, idleFunds] = await Promise.all([this.positions(address), this.idle(address, valuer)]);
    const valued = lendingPositions && await valuePositions(valuer, lendingPositions);
    return {
      address, network: this.d.config.network, holdings, lendingPositions: valued, ...positions, positionsFrom: this.d.positions?.providers ?? [],
      openFlows: await openFlowViews(db, address, this.d.now()), idleFunds, valuation, netWorth: netWorth(valuation, valued),
    };
  }

  private async idle(address: string, valuer: ValuationService): Promise<IdleFundsView[] | null> {
    if (this.d.config.network !== "mainnet") return [];
    if (!this.d.positions?.idle) return null;
    try {
      const funds = await this.d.positions.idle(address);
      if (!funds.length) return [];
      const { items } = await valuer.value(funds.map((f) => ({ assetId: f.assetId, amount: BigInt(f.amount), decimals: f.decimals })));
      return funds.map(({ assetId, amount, decimals }, i) => ({ assetId, amount, decimals, value: items[i]!.valuationStatus === "ok" ? items[i]!.value : null }));
    } catch (err) {
      this.d.log?.("lending account balances failed", err);
      return null;
    }
  }

  private async positions(address: string): Promise<{ lendingPositions: LendingPositionView[] | null } & Pick<PortfolioView, "positionsStatus" | "positionsError">> {
    if (this.d.config.network !== "mainnet") return { lendingPositions: [], positionsStatus: "unsupported_network" };
    const source = this.d.positions;
    if (!source) return { lendingPositions: null, positionsStatus: "not_configured" };
    try {
      return { lendingPositions: await source.positions(address), positionsStatus: "ok" };
    } catch (err) {
      this.d.log?.("lending positions failed", err);
      return {
        lendingPositions: null, positionsStatus: "unavailable",
        positionsError: {
          code: err instanceof AppError ? err.code : "provider_unavailable",
          message: err instanceof AppError ? err.message : "lending positions are unavailable",
        },
      };
    }
  }
}

const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
// created_at is stored with microseconds but handled as ms in JS; compare at ms resolution.
const createdMs = sql`date_trunc('milliseconds', ${transactions.createdAt})`;

export type TransactionView = {
  id: string; chain: string; kind: string; hash: string | null; status: string;
  quoteId: string | null; flowStepId: string | null; result: unknown; createdAt: string; updatedAt: string;
  /** What a swap traded, as quoted; null for every other kind. */
  trade: { side: "buy" | "sell"; assetId: string; amountIn: string; amountOut: string } | null;
  /** What a payment read from the network moved (view-only mode); null for our own records. */
  transfer: { code: string; amount: string; decimals: number } | null;
};

export class TransactionsService {
  private stellar?: StellarClient;
  private log: (msg: string, err: unknown) => void;
  constructor(stellar: StellarClient | undefined, log: (msg: string, err: unknown) => void = () => {}) {
    this.stellar = stellar;
    this.log = log;
  }

  /** Cursor is "<created_at ISO>_<id>": (created_at, id) is a total order, so ties never drop or repeat rows. */
  async list(db: Db, address: string, limit: number, cursor?: string): Promise<{ items: TransactionView[]; nextCursor: string | null }> {
    assertAddress(address);
    let after: SQLCursor | undefined;
    if (cursor !== undefined) {
      const m = CURSOR.exec(cursor);
      if (!m || Number.isNaN(Date.parse(m[1]))) throw badRequest("invalid_request", "invalid cursor");
      after = { at: new Date(m[1]), id: m[2] };
    }
    const where = and(
      eq(transactions.address, address),
      after ? or(
        sql`${createdMs} < ${after.at}`,
        and(sql`${createdMs} = ${after.at}`, lt(transactions.id, after.id)),
      ) : undefined,
    );
    let rows = await db.select().from(transactions).where(where)
      .orderBy(desc(createdMs), desc(transactions.id)).limit(limit + 1);
    const more = rows.length > limit;
    rows = rows.slice(0, limit);

    const pending = rows.filter((r) => r.status === "submitted" && r.chain === "stellar" && r.hash);
    if (this.stellar && pending.length) {
      const stellar = this.stellar;
      await Promise.all(pending.map((r) => stellar.refresh(db, r.id).catch((e) => this.log(`refresh of transaction ${r.id} failed`, e))));
      const fresh = await db.select().from(transactions).where(inArray(transactions.id, pending.map((r) => r.id)));
      const byId = new Map(fresh.map((r) => [r.id, r]));
      rows = rows.map((r) => byId.get(r.id) ?? r);
    }
    const quoteIds = rows.flatMap((r) => (r.kind === "swap" && r.quoteId ? [r.quoteId] : []));
    const traded = new Map((quoteIds.length ? await db.select({
      id: quotes.id, side: quotes.side, assetId: quotes.assetId, amountIn: quotes.amountIn, amountOut: quotes.amountOut,
    }).from(quotes).where(inArray(quotes.id, quoteIds)) : []).map(({ id, ...trade }) => [id, trade]));
    const last = rows[rows.length - 1];
    return {
      items: rows.map((r) => ({
        id: r.id, chain: r.chain, kind: r.kind, hash: r.hash, status: r.status, quoteId: r.quoteId,
        flowStepId: r.flowStepId, result: r.result, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
        trade: (r.kind === "swap" && r.quoteId && traded.get(r.quoteId)) || null, transfer: null,
      })),
      nextCursor: more && last ? `${last.createdAt.toISOString()}_${last.id}` : null,
    };
  }
}
interface SQLCursor { at: Date; id: string }
