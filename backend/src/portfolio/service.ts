import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { transactions } from "../db/schema.ts";
import { AppError, badRequest } from "../errors.ts";
import { isContractId, assertAddress } from "../http.ts";
import { registry } from "../registry/service.ts";
import { usdcAssetId } from "../registry/seed.ts";
import type { StellarClient } from "../stellar/client.ts";
import { ValuationService } from "../valuation/service.ts";
import { openFlowViews } from "../flows/engine.ts";
import type { FlowView } from "../flows/engine.ts";
import type { PriceSource, Valuation } from "../valuation/service.ts";

export interface LendingPositionView {
  marketId: string;
  collateralAssetId: string;
  collateral: { amount: string; decimals: number }; // decimal-integer base units
  debtAssetId: string;
  debt: { amount: string; decimals: number };
}
export interface PositionsSource {
  positions(stellarAddress: string): Promise<LendingPositionView[]>;
}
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
  lendingPositions: LendingPositionView[] | null;
  positionsStatus: PositionsStatus;
  positionsError?: { code: string; message: string };
  openFlows: FlowView[];
  valuation: Valuation;
}

export interface PortfolioDeps {
  config: Config;
  stellar: StellarClient;
  prices?: PriceSource;
  positions?: PositionsSource;
  now: () => Date;
  log?: (msg: string, err: unknown) => void;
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

    const valuation = await new ValuationService(this.d.prices, this.d.now, usdcAssetId(this.d.config),
      (e) => this.d.log?.("price source failed", e))
      .value(holdings.flatMap((h) => (h.amount === null ? [] : [{ assetId: h.assetId, amount: BigInt(h.amount), decimals: h.decimals }])));
    valuation.excludedFromTotal.push(...unavailable);
    return {
      address, network: this.d.config.network, holdings, ...(await this.positions(address)),
      openFlows: await openFlowViews(db, address, this.d.now()), valuation,
    };
  }

  private async positions(address: string): Promise<Pick<PortfolioView, "lendingPositions" | "positionsStatus" | "positionsError">> {
    if (this.d.config.network !== "mainnet") return { lendingPositions: [], positionsStatus: "unsupported_network" };
    const source = this.d.positions;
    if (!source) return { lendingPositions: null, positionsStatus: "not_configured" };
    try {
      return { lendingPositions: await source.positions(address), positionsStatus: "ok" };
    } catch (err) {
      this.d.log?.("lending positions failed", err);
      const e = err as { code?: unknown; message?: unknown };
      return {
        lendingPositions: null, positionsStatus: "unavailable",
        positionsError: {
          code: typeof e?.code === "string" ? e.code : "provider_unavailable",
          message: e instanceof AppError ? e.message : "lending positions are unavailable",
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
    const last = rows[rows.length - 1];
    return {
      items: rows.map((r) => ({
        id: r.id, chain: r.chain, kind: r.kind, hash: r.hash, status: r.status, quoteId: r.quoteId,
        flowStepId: r.flowStepId, result: r.result, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
      })),
      nextCursor: more && last ? `${last.createdAt.toISOString()}_${last.id}` : null,
    };
  }
}
interface SQLCursor { at: Date; id: string }
