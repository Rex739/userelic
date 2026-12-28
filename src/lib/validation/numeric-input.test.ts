import { describe, expect, it } from "vitest";
import { decimalInput, integerInput } from "./numeric-input";

describe("numeric input editing", () => {
  it("allows decimal editing and normalizes the decimal comma", () => {
    for (const value of ["", ".", "0", "1.", ".5", "123.45"]) expect(decimalInput(value)).toBe(value);
    expect(decimalInput("12,5")).toBe("12.5");
  });
  it("rejects letters, pasted mixed values, and extra separators", () => {
    for (const value of ["abc", "1e3", "-1", "1a2", "1.2.3", "1,2.3", "1 000"]) expect(decimalInput(value)).toBeUndefined();
  });
  it("allows only digits for numeric memos", () => {
    expect(integerInput("")).toBe(true);
    expect(integerInput("0123456789")).toBe(true);
    for (const value of ["1a", "-1", "1.5", "1e3"]) expect(integerInput(value)).toBe(false);
  });
});
