import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/services/api/client";
import type { FlowStep, LendingFlow } from "@/services/api/lending";
import { runFlow, type FlowActions } from "./run-flow";

const tx = { kind: "stellar_tx" as const, xdr: "x", networkPassphrase: "p", description: "send" };
const message = { kind: "sep53_message" as const, message: "m", description: "approve" };
const flow = (step: Partial<FlowStep>, over: Partial<LendingFlow> = {}): LendingFlow => ({
  id: "f", provider: "templar", type: "borrow", status: "active", currentStep: 1, steps: [{ position: 1, kind: "prepare", status: "pending", description: "step", ...step }], ...over,
});
const waiting = (signing: FlowStep["signing"]) => flow({ status: "awaiting_signature", signing });
const done = flow({ status: "succeeded" }, { status: "succeeded" });

const setup = (over: Partial<FlowActions> = {}) => ({
  read: vi.fn(async () => done), refresh: vi.fn(async () => done), submit: vi.fn(async () => done), pause: vi.fn(async () => {}),
  signTransaction: vi.fn(async () => "signed-x"), signMessage: vi.fn(async () => "signature"), ...over,
}) satisfies FlowActions;

describe("runFlow", () => {
  it("signs each kind of step, waits in between and reports progress", async () => {
    const actions = setup({ submit: vi.fn().mockResolvedValueOnce(flow({})).mockResolvedValueOnce(done), read: vi.fn(async () => waiting(message)) });
    const seen: string[] = [];
    expect(await runFlow(waiting(tx), actions, 0n, (f) => seen.push(f.status))).toBe(done);
    expect(actions.submit).toHaveBeenNthCalledWith(1, "f", { signedXdr: "signed-x" });
    expect(actions.submit).toHaveBeenNthCalledWith(2, "f", { signature: "signature" });
    expect(actions.pause).toHaveBeenCalledTimes(1);
    expect(seen).toEqual(["active", "active", "active", "succeeded"]);
  });
  it("never signs an expired request: it asks for a new one", async () => {
    const actions = setup();
    await runFlow(waiting({ ...tx, expired: true }), actions, 0n);
    expect(actions.refresh).toHaveBeenCalledOnce();
    expect(actions.signTransaction).not.toHaveBeenCalled();
  });
  it("looks again when the step has already moved on", async () => {
    const actions = setup({ submit: vi.fn().mockRejectedValue(new ApiError(409, "unexpected_signature", "moved")) });
    expect(await runFlow(waiting(message), actions, 0n)).toBe(done);
  });
  it("stops when the user declines or the backend refuses", async () => {
    await expect(runFlow(waiting(tx), setup({ signTransaction: vi.fn().mockRejectedValue(new Error("declined")) }), 0n)).rejects.toThrow("declined");
    await expect(runFlow(waiting(tx), setup({ submit: vi.fn().mockRejectedValue(new ApiError(400, "invalid_signature", "bad")) }), 0n)).rejects.toThrow("bad");
  });
  it("says whether money has moved when a loan fails", async () => {
    const failed: FlowStep = { position: 2, kind: "ua_sign", status: "failed", description: "", error: { code: "x", message: "no liquidity" } };
    const after = (kind: string, position: number) => ({ ...flow({}, { status: "failed" as const }), steps: [{ position, kind, status: "succeeded" as const, description: "" }, failed] });
    await expect(runFlow(after("stellar_tx", 0), setup(), 0n)).rejects.toThrow("no liquidity. Part of it had already gone through");
    await expect(runFlow({ ...after("stellar_tx", 0), provider: "xoxno" }, setup(), 0n)).rejects.toThrow("no liquidity. Your collateral had already been deposited");
    await expect(runFlow(after("ua_sign", 1), setup(), 0n)).rejects.toThrow("send it back to your wallet");
    await expect(runFlow(after("ua_sign", 0), setup(), 0n)).rejects.toThrow("No money was moved");
  });
  it("signs a transfer only within the fee the user agreed to", async () => {
    const transfer: LendingFlow = { ...flow({}), currentStep: 2, steps: [
      { position: 1, kind: "prepare", status: "succeeded", description: "", result: { bridgeFee: "30", serviceFee: "5" } },
      { position: 2, kind: "ua_sign", status: "awaiting_signature", description: "", signing: message },
    ] };
    const actions = setup();
    await expect(runFlow(transfer, actions, 34n)).rejects.toMatchObject({ name: "FeeNotAgreed", fee: 35n });
    expect(actions.signMessage).not.toHaveBeenCalled();
    expect(await runFlow(transfer, actions, 35n)).toBe(done);
  });
});
