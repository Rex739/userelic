import { afterEach, describe, expect, it, vi } from "vitest";
import { hasSeenGuide, markGuideSeen } from "./seen";

afterEach(() => vi.unstubAllGlobals());

describe("welcome guide", () => {
  it("is shown once to each user of a browser", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
    expect(hasSeenGuide("a")).toBe(false);
    markGuideSeen("a");
    expect(hasSeenGuide("a")).toBe(true);
    expect(hasSeenGuide("b")).toBe(false);
  });
  it("stays out of the way when the browser blocks storage", () => {
    const blocked = () => { throw new Error("SecurityError"); };
    vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
    expect(() => markGuideSeen("a")).not.toThrow();
    expect(hasSeenGuide("a")).toBe(true);
  });
});
