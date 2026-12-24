import { submitAndConfirm } from "@/lib/stellar/submit";
import type { Quote, SwapBuild } from "@/services/api/swap";
import type { SigningRequest, SubmitResult } from "@/services/api/transactions";

export interface TradeSteps {
  quote(): Promise<Quote>;
  build(quoteId: string): Promise<SwapBuild>;
  sign(request: SigningRequest): Promise<string>;
  submit(quoteId: string, signedXdr: string): Promise<SubmitResult>;
}
/** What the user saw and agreed to. The trade stops rather than do worse. */
export interface Agreed { minOut: bigint; setupFee: bigint }
export type TradeStage = "pricing" | "preparing" | "trading";

const MAX_ROUNDS = 3; // at most one round of preparation is expected before the swap

/**
 * Runs a trade to completion and returns the swap's hash. A new asset or an unpaid setup fee needs a transaction of
 * its own first, after which the price is fetched again, so the agreed limits are checked in every round.
 */
export async function executeTrade(steps: TradeSteps, agreed: Agreed, onStage: (stage: TradeStage) => void = () => {}): Promise<string> {
  for (let round = 0; round < MAX_ROUNDS; round++) {
    onStage("pricing");
    const quote = await steps.quote();
    if (BigInt(quote.minOut) < agreed.minOut) throw new Error("The price moved. Review the new price and try again.");
    const build = await steps.build(quote.quoteId);
    if (BigInt(build.setupFee?.amount ?? "0") > agreed.setupFee) throw new Error("The wallet setup fee changed. Reload the page to review it.");

    const swapping = build.steps.includes("swap");
    onStage(swapping ? "trading" : "preparing");
    let hash: string | undefined;
    for (const request of build.signing) {
      const signedXdr = await steps.sign(request);
      hash = await submitAndConfirm(() => steps.submit(quote.quoteId, signedXdr));
    }
    if (swapping && hash) return hash;
  }
  throw new Error("We could not finish preparing your wallet. Please try again.");
}
