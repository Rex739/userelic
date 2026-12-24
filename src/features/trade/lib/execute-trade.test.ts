import { describe, expect, it, vi } from "vitest";
import type { Quote, SwapBuild } from "@/services/api/swap";
import type { SubmitResult } from "@/services/api/transactions";
import { executeTrade, type TradeSteps } from "./execute-trade";

const signing = (xdr: string) => [{ kind: "stellar_tx" as const, xdr, networkPassphrase: "p", description: xdr }];
const swap: SwapBuild = { steps: ["swap"], signing: signing("swap") };
const prepare: SwapBuild = { steps: ["change_trust", "setup_fee"], signing: signing("prepare"), setupFee: { amount: "30", decimals: 7 } };
const agreed = { minOut: 100n, setupFee: 30n };

function setup({ minOuts = ["100"], builds = [swap], statuses = ["succeeded"] }: { minOuts?: string[]; builds?: SwapBuild[]; statuses?: SubmitResult["transaction"]["status"][] } = {}) {
  const next = <T,>(list: T[]) => (list.length > 1 ? list.shift()! : list[0]!);
  let n = 0;
  return {
    quote: vi.fn(async () => ({ quoteId: `q${++n}`, amountOut: "101", minOut: next(minOuts) }) as Quote),
    build: vi.fn(async () => next(builds)),
    sign: vi.fn(async (request) => `signed-${request.xdr}`),
    submit: vi.fn(async (_id: string, xdr: string) => ({ transaction: { hash: `hash-${xdr}`, status: next(statuses) } })),
  } satisfies TradeSteps;
}

describe("executeTrade", () => {
  it("swaps straight away when the wallet is ready", async () => {
    const steps = setup();
    expect(await executeTrade(steps, agreed)).toBe("hash-signed-swap");
    expect(steps.submit).toHaveBeenCalledExactlyOnceWith("q1", "signed-swap");
  });

  it("prepares the wallet first, then swaps on a fresh quote", async () => {
    const steps = setup({ builds: [prepare, swap] });
    const stages: string[] = [];
    expect(await executeTrade(steps, agreed, (s) => stages.push(s))).toBe("hash-signed-swap");
    expect(steps.submit.mock.calls).toEqual([["q1", "signed-prepare"], ["q2", "signed-swap"]]);
    expect(stages).toEqual(["pricing", "preparing", "pricing", "trading"]);
  });

  it("signs nothing when the new minimum is below the agreed one, even if the expected amount is not", async () => {
    const steps = setup({ minOuts: ["99"] });
    await expect(executeTrade(steps, agreed)).rejects.toThrow("price moved");
    expect(steps.sign).not.toHaveBeenCalled();
  });

  it("does not swap when the price worsens during preparation", async () => {
    const steps = setup({ minOuts: ["100", "99"], builds: [prepare, swap] });
    await expect(executeTrade(steps, agreed)).rejects.toThrow("price moved");
    expect(steps.submit).toHaveBeenCalledTimes(1);
  });

  it("signs nothing when the setup fee is more than the user was shown", async () => {
    const steps = setup({ builds: [prepare] });
    await expect(executeTrade(steps, { ...agreed, setupFee: 0n })).rejects.toThrow("setup fee changed");
    expect(steps.sign).not.toHaveBeenCalled();
  });

  it("checks again on a slow transaction without signing another", async () => {
    const steps = setup({ statuses: ["submitted", "succeeded"] });
    expect(await executeTrade(steps, agreed)).toBe("hash-signed-swap");
    expect(steps.sign).toHaveBeenCalledTimes(1);
    expect(steps.submit).toHaveBeenCalledTimes(2);
  });

  it.each([["failed", "did not accept"], ["submitted", "longer than usual"]] as const)("stops when a transaction ends %s", async (status, message) => {
    await expect(executeTrade(setup({ statuses: [status] }), agreed)).rejects.toThrow(message);
  });

  it("gives up when preparation never ends", async () => {
    await expect(executeTrade(setup({ builds: [prepare] }), agreed)).rejects.toThrow("could not finish preparing");
  });
});
