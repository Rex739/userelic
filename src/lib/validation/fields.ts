import { StrKey } from "@stellar/stellar-sdk";
import { z } from "zod";
import { parseUnits } from "@/lib/money";

export const amountField = (decimals: number, options: { optional?: boolean; validate?: (amount: bigint) => string | undefined } = {}) =>
  z.string().superRefine((value, ctx) => {
    if (!value && options.optional) return;
    const amount = parseUnits(value, decimals);
    if (!amount) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter a valid amount." }); return; }
    const error = options.validate?.(amount);
    if (error) ctx.addIssue({ code: z.ZodIssueCode.custom, message: error });
  });

export const stellarAddress = z.string().trim().refine((value) => StrKey.isValidEd25519PublicKey(value), "Enter a valid Stellar address.");

export const memoFields = z.object({ memo: z.string(), memoType: z.enum(["text", "id"]) }).superRefine(({ memo, memoType }, ctx) => {
  const value = memo.trim();
  if (!value) return;
  if (memoType === "text" && new TextEncoder().encode(value).length > 28)
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["memo"], message: "Text memos can contain at most 28 bytes." });
  if (memoType === "id" && (!/^\d+$/.test(value) || BigInt(value) > 18446744073709551615n))
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["memo"], message: "Enter a valid memo number." });
});
