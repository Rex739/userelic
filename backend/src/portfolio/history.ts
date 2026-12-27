/*
 * How a user's portfolio value changed over time. Neither Stellar nor our price source can tell what a portfolio was
 * worth in the past, so we write it down ourselves, a few times a day, starting when the wallet is opened.
 */
import { and, asc, eq, gt, isNotNull, notExists, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { portfolioSnapshots, users } from "../db/schema.ts";
import { VALUE_DECIMALS } from "../valuation/service.ts";
import type { PortfolioService, PortfolioView } from "./service.ts";

const HOUR_MS = 3_600_000, DAY_MS = 24 * HOUR_MS;
export const SNAPSHOT_EVERY_MS = 6 * HOUR_MS;
const RETRY_AFTER_MS = HOUR_MS / 2;
/** One portfolio is read per pass: a read makes several requests to public Stellar servers, which limit them. */
export const HISTORY_INTERVAL_MS = 5_000;

export const RANGES = { week: 7 * DAY_MS, month: 30 * DAY_MS, year: 365 * DAY_MS, all: undefined } as const;
export type HistoryRange = keyof typeof RANGES;
export interface HistoryView { points: { at: string; value: string }[]; valueDecimals: number }

/**
 * The value to record, or undefined when any part of it is unknown: a missing price must not look like a loss. Assets
 * outside our registry, such as XLM, are never part of the value.
 */
export function knownValue({ holdings, valuation, netWorth, lendingPositions }: PortfolioView): string | undefined {
  const valued = new Map(valuation.items.map((i) => [i.assetId, i.valuationStatus]));
  if (holdings.some((h) => h.known && valued.get(h.assetId) !== "ok")) return undefined;
  if (lendingPositions === null || netWorth.netUsd === null) return undefined;
  return netWorth.netUsd;
}

export class PortfolioHistory {
  private readonly portfolio: Pick<PortfolioService, "get">;
  private readonly now: () => Date;
  private readonly log: (msg: string, detail: unknown) => void;
  private readonly retryAt = new Map<string, number>();

  constructor(portfolio: Pick<PortfolioService, "get">, now: () => Date, log: (msg: string, detail: unknown) => void = () => {}) {
    this.portfolio = portfolio;
    this.now = now;
    this.log = log;
  }

  /** Records the next user whose last value is old enough, if any. */
  async run(db: Db): Promise<void> {
    const now = this.now().getTime();
    for (const [address, at] of this.retryAt) if (at <= now) this.retryAt.delete(address);
    const recent = db.select({ x: sql`1` }).from(portfolioSnapshots)
      .where(and(eq(portfolioSnapshots.address, users.address), gt(portfolioSnapshots.at, new Date(now - SNAPSHOT_EVERY_MS))));
    const due = await db.select({ address: users.address }).from(users).where(and(isNotNull(users.fundedAt), notExists(recent)))
      .orderBy(asc(users.createdAt)).limit(this.retryAt.size + 1);
    const address = due.find((u) => !this.retryAt.has(u.address))?.address;
    if (!address) return;
    let value: string | undefined;
    try {
      value = knownValue(await this.portfolio.get(db, address));
    } catch (err) {
      this.log("portfolio value could not be read", err);
    }
    if (value === undefined) this.retryAt.set(address, now + RETRY_AFTER_MS);
    else await db.insert(portfolioSnapshots).values({ address, at: new Date(now), value });
  }

  /** Repeats `run`, one at a time, until stopped. The timer never keeps the process alive. */
  start(db: Db, intervalMs = HISTORY_INTERVAL_MS): { stop(): Promise<void> } {
    let inFlight: Promise<void> | undefined;
    const timer = setInterval(() => {
      inFlight ??= this.run(db).catch((err) => this.log("portfolio history pass failed", err)).finally(() => { inFlight = undefined; });
    }, intervalMs);
    timer.unref();
    return { stop: async () => { clearInterval(timer); await inFlight; } };
  }
}

/** Oldest first. Longer ranges have one point a day, its last. */
export async function portfolioHistory(db: Db, address: string, range: HistoryRange, now: Date): Promise<HistoryView> {
  const span = RANGES[range];
  const rows = await db.select({ at: portfolioSnapshots.at, value: portfolioSnapshots.value }).from(portfolioSnapshots)
    .where(and(eq(portfolioSnapshots.address, address), ...(span ? [gt(portfolioSnapshots.at, new Date(now.getTime() - span))] : [])))
    .orderBy(asc(portfolioSnapshots.at));
  const daily = range === "year" || range === "all";
  const day = (at: Date) => at.toISOString().slice(0, 10);
  const points = daily ? rows.filter((r, i) => !rows[i + 1] || day(rows[i + 1]!.at) !== day(r.at)) : rows;
  return { points: points.map((p) => ({ at: p.at.toISOString(), value: p.value })), valueDecimals: VALUE_DECIMALS };
}
