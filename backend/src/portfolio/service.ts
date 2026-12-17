import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { transactions } from "../db/schema.ts";
import { badRequest } from "../errors.ts";
import { isContractId, assertAddress } from "../http.ts";
import { registry } from "../registry/service.ts";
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
  amount: string;
  decimals: number;
  known: boolean;
}
export interface PortfolioView {
  address: string;
  network: string;
  holdings: HoldingView[];
  lendingPositions: LendingPositionView[];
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
          amount: b.balance.toString(), decimals: a?.decimals ?? b.decimals, known: a !== undefined,
        });
      }
    }
    const tokens = assets.filter((a) => a.kind === "soroban" && !known.has(a.id));
    const bals = await Promise.all(tokens.map((a) => stellar.getTokenBalance(a.contractId, address)));
    tokens.forEach((a, i) => {
      if (bals[i] > 0n)
        holdings.push({ assetId: a.id, code: a.code, amount: bals[i].toString(), decimals: a.decimals, known: true });
    });

    const usdc = assets.find((a) => a.code === "USDC");
    const valuation = await new ValuationService(this.d.prices, this.d.now, usdc?.id,
      (e) => this.d.log?.("price source failed", e))
      .value(holdings.map((h) => ({ assetId: h.assetId, amount: BigInt(h.amount), decimals: h.decimals })));
    const lendingPositions = (await this.d.positions?.positions(address)) ?? [];
    return { address, network: this.d.config.network, holdings, lendingPositions, openFlows: await openFlowViews(db, address, this.d.now()), valuation };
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
