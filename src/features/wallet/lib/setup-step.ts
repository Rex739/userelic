import type { WalletSetup } from "@/services/api/wallet";

/**
 * top_up: more XLM is needed first. convert: one signature turns spare XLM into USDC, and USDC on if needed.
 * enable: one signature turns USDC on. no_price: there is spare XLM, but no fair price for it now. done: nothing to do.
 */
export type SetupStep = "top_up" | "convert" | "enable" | "no_price" | "done";

export function setupStep({ missing, receive, usdcReady, convert }: WalletSetup): SetupStep {
  if (missing !== "0") return "top_up";
  if (receive !== null) return "convert";
  if (!usdcReady) return "enable";
  return convert === "0" ? "done" : "no_price";
}
