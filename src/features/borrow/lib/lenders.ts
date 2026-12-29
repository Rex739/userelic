import type { Lender } from "@/services/api/lending";

/** What differs between lenders in the words we show. */
export const lenders: Record<Lender, { name: string; detail: string }> = {
  templar: { name: "Templar", detail: "Loans are provided by Templar on the NEAR network." },
  xoxno: {
    name: "XOXNO",
    detail: "Loans are provided by XOXNO, a new and small lender on Stellar. One key can change how it works at about a minute's notice, so a mistake or misuse there could cost you your collateral.",
  },
};
