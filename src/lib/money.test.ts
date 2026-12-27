import { describe, expect, it } from "vitest";
import { formatShare, formatUnits, formatUsd, parseUnits, unitsToDecimal, formatSignedUsd } from "./money";

describe("parseUnits", () => {
  it.each([["1.5", 7, 15000000n], ["0.0000001", 7, 1n], [" 2 ", 7, 20000000n], [".5", 1, 5n], ["3.", 0, 3n], ["1", 18, 10n ** 18n]])(
    "reads %s", (text, decimals, units) => expect(parseUnits(text, decimals)).toBe(units));
  it.each(["", ".", "0", "0.0", "-1", "1e5", "1,000", "abc", "0.00000001"])("rejects %j", (text) => expect(parseUnits(text, 7)).toBeUndefined());
});

describe("formatting", () => {
  it("round-trips exactly, past the precision of a number", () => {
    const units = 123456789012345678901234567890n;
    expect(parseUnits(unitsToDecimal(units, 18), 18)).toBe(units);
  });
  it("groups, and cuts instead of rounding up", () => {
    expect(formatUnits("12345678999999", 7)).toBe("1,234,567.8999");
    expect(formatUnits("10000000", 7)).toBe("1");
    expect(formatUsd("19999999", 7)).toBe("$1.99");
    expect(formatUsd("0", 7)).toBe("$0.00");
  });
  it("never shows a holding as zero", () => {
    expect(formatUnits("1", 7)).toBe("<0.0001");
    expect(formatUsd("1", 7)).toBe("<$0.01");
  });
  it("formats shares", () => {
    expect(formatShare(1n, 3n)).toBe("33.3%");
    expect(formatShare(0n, 0n)).toBe("—");
  });
});

describe("formatSignedUsd", () => {
  it("shows losses, and gains when asked", () => {
    expect(formatSignedUsd(-15_000_000n, 7)).toBe("−$1.50");
    expect(formatSignedUsd(15_000_000n, 7)).toBe("$1.50");
    expect(formatSignedUsd(15_000_000n, 7, { plus: true })).toBe("+$1.50");
    expect(formatSignedUsd(0n, 7, { plus: true })).toBe("$0.00");
  });
});
