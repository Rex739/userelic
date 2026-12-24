import type { SubmitResult } from "@/services/api/transactions";

const ATTEMPTS = 3;

/**
 * Submits a signed transaction and waits for its outcome. The backend recognises a transaction it already has, so
 * sending the same one again only checks on it and can never apply it twice.
 */
export async function submitAndConfirm(submit: () => Promise<SubmitResult>): Promise<string> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const { transaction } = await submit();
    if (transaction.status === "succeeded") return transaction.hash;
    if (transaction.status === "failed") throw new Error("The network did not accept the transaction. Please try again.");
  }
  throw new Error("The network is taking longer than usual. Check Activity before trying again.");
}
