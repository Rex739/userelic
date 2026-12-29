import { describe, expect, it } from "vitest";
import { toDrawing, toSeries } from "./history-series";

const DAY = 86_400_000, T0 = Date.parse("2026-12-20T00:00:00Z");
const history = (...points: [day: number, value: string][]) => ({ points: points.map(([day, value]) => ({ at: new Date(T0 + day * DAY).toISOString(), value })), valueDecimals: 7 });

describe("portfolio history", () => {
  it("ends with today's value and measures the change from the first", () => {
    const series = toSeries(history([0, "100"], [1, "80"]), 150n, T0 + 2 * DAY)!;
    expect(series.points.map(({ value }) => value)).toEqual([100n, 80n, 150n]);
    expect(series.change).toBe(50n);
  });
  it("leaves today out when it is not known, and can fall below zero", () => {
    expect(toSeries(history([0, "100"], [1, "-20"]), null, T0 + 2 * DAY)).toMatchObject({ change: -120n, points: [{}, {}] });
  });
  it("waits until there is something to compare", () => {
    expect(toSeries(history(), 5n, T0)).toBeUndefined();
    expect(toSeries(history([0, "5"]), 5n, T0 + DAY)).toBeUndefined();
  });
  it("breaks the line where nothing was recorded", () => {
    const { points } = toSeries(history([0, "10000000"], [1, "20000000"], [4, "30000000"]), null, T0)!;
    expect(toDrawing(points, 7).map(({ y }) => y)).toEqual([1, 2, null, 3]);
  });
});
