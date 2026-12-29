import type { PortfolioHistory } from "@/services/api/portfolio";

export interface HistoryPoint { at: number; value: bigint }
export interface HistorySeries {
  points: HistoryPoint[];
  /** Last value minus first. */
  change: bigint;
}

/** Values are recorded every 6 hours, and long ranges keep one a day. A longer silence is a gap, not a straight line. */
export const MAX_GAP_MS = 36 * 3_600_000;

/** The recorded values followed by today's, when that one is fully known. Undefined until there is something to compare. */
export function toSeries({ points }: PortfolioHistory, current: bigint | null, now: number): HistorySeries | undefined {
  if (points.length < 2) return undefined;
  const all = points.map(({ at, value }) => ({ at: Date.parse(at), value: BigInt(value) }));
  if (current !== null && now > all.at(-1)!.at) all.push({ at: now, value: current });
  return { points: all, change: all.at(-1)!.value - all[0]!.value };
}

/** Points for drawing: only positions on the screen are JavaScript numbers. A null value breaks the line. */
export function toDrawing(points: HistoryPoint[], decimals: number): { at: number; y: number | null; value?: bigint }[] {
  return points.flatMap((point, i) => {
    const drawn = { at: point.at, y: Number(point.value) / 10 ** decimals, value: point.value };
    const next = points[i + 1];
    return next && next.at - point.at > MAX_GAP_MS ? [drawn, { at: (point.at + next.at) / 2, y: null }] : [drawn];
  });
}
