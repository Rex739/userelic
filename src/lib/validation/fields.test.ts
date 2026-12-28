import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { amountField, memoFields, stellarAddress } from "./fields";

describe("form validation", () => {
  it("checks positive amounts, precision, and balance limits", () => {
    const amount = amountField(2, { validate: (value) => value > 1000n ? "Too much" : undefined });
    expect(amount.safeParse("1.23").success).toBe(true);
    for (const value of ["", "0", "1.234", "-1", "10.01"]) expect(amount.safeParse(value).success).toBe(false);
    expect(amountField(2, { optional: true }).safeParse("").success).toBe(true);
  });

  it("validates the Stellar address checksum", () => {
    const address = Keypair.random().publicKey();
    expect(stellarAddress.safeParse(` ${address} `).success).toBe(true);
    expect(stellarAddress.safeParse(`${address.slice(0, -1)}${address.endsWith("A") ? "B" : "A"}`).success).toBe(false);
  });

  it("validates memo length in bytes and unsigned 64-bit IDs", () => {
    expect(memoFields.safeParse({ memoType: "text", memo: "é".repeat(14) }).success).toBe(true);
    expect(memoFields.safeParse({ memoType: "text", memo: "é".repeat(15) }).success).toBe(false);
    expect(memoFields.safeParse({ memoType: "id", memo: "18446744073709551615" }).success).toBe(true);
    expect(memoFields.safeParse({ memoType: "id", memo: "18446744073709551616" }).success).toBe(false);
    expect(memoFields.safeParse({ memoType: "id", memo: "1.5" }).success).toBe(false);
  });
});
