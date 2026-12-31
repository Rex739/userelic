import { ApiError } from "@/services/api/client";
import type { FlowStep, LendingFlow, MessageRequest } from "@/services/api/lending";
import type { SigningRequest } from "@/services/api/transactions";

export interface FlowActions {
  read(id: string): Promise<LendingFlow>;
  refresh(id: string): Promise<LendingFlow>;
  signTransaction(request: SigningRequest): Promise<string>;
  signMessage(request: MessageRequest): Promise<string>;
  submit(id: string, body: { signedXdr: string } | { signature: string }): Promise<LendingFlow>;
  /** Waits before the next look; rejects when the user has left the page. */
  pause(): Promise<void>;
}

/** The step already moved on, or its text was replaced: look again instead of failing. */
const outdated = (error: unknown) => error instanceof ApiError && ["unexpected_signature", "signature_expired"].includes(error.code);

export const currentStep = (flow: LendingFlow): FlowStep | undefined => flow.steps.find(({ position }) => position === flow.currentStep);

/** True once any money has moved, so the user must not simply start again. A message signed first only opens the account. */
export const hasMovedMoney = (flow: LendingFlow) => flow.steps.some(({ kind, position, status }) =>
  status === "succeeded" && (kind === "stellar_tx" || (kind === "ua_sign" && position > 0)));

export class FlowFailed extends Error {
  constructor(flow: LendingFlow) {
    const reason = flow.steps.find(({ status }) => status === "failed")?.error?.message;
    super(`This did not complete${reason ? `: ${reason}` : ""}. ${hasMovedMoney(flow)
      ? flow.provider === "xoxno"
        ? "Your collateral had already been deposited. You can borrow against it or take it back on this page."
        : "Part of it had already gone through, and that money is in your lending account. You can send it back to your wallet or use it for a loan on this page."
      : "No money was moved."}`);
    this.name = "FlowFailed";
  }
}

/** The transfer about to be signed costs more than the user has agreed to. Continue with `fee` once they accept. */
export class FeeNotAgreed extends Error {
  constructor(readonly fee: bigint, readonly assetId: string | undefined) {
    super("The transfer fee is higher than shown.");
    this.name = "FeeNotAgreed";
  }
}

/** Cost of the transfer that the current signature is for, taken from the step that prepared it. */
function transferFee(flow: LendingFlow) {
  const prepared = flow.steps.filter(({ kind, position }) => kind === "prepare" && position < flow.currentStep).at(-1)?.result;
  return { fee: BigInt(prepared?.bridgeFee ?? "0") + BigInt(prepared?.serviceFee ?? "0"), assetId: prepared?.assetId };
}

/**
 * Takes a loan action to its end: signs what it asks for and waits for the rest. Safe to call again on an unfinished one.
 * It never signs a transfer that costs more than `agreedFee`.
 */
export async function runFlow(flow: LendingFlow, actions: FlowActions, agreedFee: bigint, onUpdate: (flow: LendingFlow) => void = () => {}): Promise<LendingFlow> {
  for (let current = flow; ;) {
    onUpdate(current);
    if (current.status === "succeeded") return current;
    if (current.status === "failed") throw new FlowFailed(current);
    const signing = currentStep(current)?.signing;
    // The backend advances steps such as bridge settlement without a wallet signature.
    if (!signing) {
      await actions.pause();
      current = await actions.read(current.id);
    } else if (signing.expired) {
      current = await actions.refresh(current.id);
    } else {
      const { fee, assetId } = transferFee(current);
      if (fee > agreedFee) throw new FeeNotAgreed(fee, assetId);
      const body = signing.kind === "stellar_tx"
        ? { signedXdr: await actions.signTransaction(signing) }
        : { signature: await actions.signMessage(signing) };
      try {
        current = await actions.submit(current.id, body);
      } catch (error) {
        // A second tab may have advanced the flow. Refresh before signing the next request.
        if (!outdated(error)) throw error;
        await actions.pause();
        current = await actions.refresh(current.id);
      }
    }
  }
}
