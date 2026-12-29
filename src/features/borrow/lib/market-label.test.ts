import { describe, expect, it } from "vitest";
import type { Offer } from "./offers";
import { marketLabel } from "./market-label";

const offer = (code: string, marketId: string, provider = "templar") => ({ asset: { code }, market: { marketId, provider } }) as Offer;

describe("market labels", () => {
  it("distinguishes duplicate assets consistently regardless of list order", () => {
    const first = offer("deJAAA", "a");
    const second = offer("deJAAA", "b");
    expect(marketLabel(first, [second, first])).toBe("deJAAA");
    expect(marketLabel(second, [second, first])).toBe("deJAAA (2)");
    expect(marketLabel(offer("CETES", "c"), [first, second, offer("CETES", "c")])).toBe("CETES");
    expect(marketLabel(offer("CETES", "x", "xoxno"), [offer("CETES", "c"), offer("CETES", "x", "xoxno")])).toBe("CETES");
  });
});
