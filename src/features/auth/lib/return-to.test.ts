import { describe, expect, it } from "vitest";
import { safeReturnTo } from "./return-to";

describe("return after sign in", () => {
  it("preserves local dashboard destinations and removes router internals", () => {
    expect(safeReturnTo("/borrow/my-loans?view=open&_rsc=abc")).toBe("/borrow/my-loans?view=open");
    expect(safeReturnTo("/borrow/market%3Aid")).toBe("/borrow/market%3Aid");
  });
  it.each([null, "//evil.example", "/\\evil.example", "https://evil.example", "/login", "/borrowed", "/borrow/../../login"])("rejects %s", (value) => {
    expect(safeReturnTo(value)).toBe("/overview");
  });
});
