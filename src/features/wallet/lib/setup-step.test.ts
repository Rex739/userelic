import { describe, expect, it } from "vitest";
import type { WalletSetup } from "@/services/api/wallet";
import { setupStep } from "./setup-step";

const setup = (over: Partial<WalletSetup>): WalletSetup => ({
  usdcReady: false, xlmBalance: "50000000", keep: "50000000", missing: "0", convert: "0", receive: null, minReceive: null, signing: [], ...over,
});

describe("setupStep", () => {
  it.each([
    ["top_up", { missing: "10000000" }],
    ["enable", {}],
    ["convert", { convert: "950000000", receive: "95000000" }],
    ["convert", { usdcReady: true, convert: "950000000", receive: "95000000" }],
    ["enable", { convert: "950000000" }],
    ["no_price", { usdcReady: true, convert: "950000000" }],
    ["done", { usdcReady: true }],
  ] as const)("is %s for %o", (step, over) => expect(setupStep(setup(over))).toBe(step));
});
