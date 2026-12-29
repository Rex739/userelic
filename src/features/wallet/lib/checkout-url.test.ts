import { describe, expect, it } from "vitest";
import { checkoutUrl } from "./checkout-url";

describe("checkoutUrl", () => {
  it("opens only the provider's own site, with the signed address unchanged", () => {
    const signed = "https://buy.moonpay.com/?apiKey=pk&allowedIpAddress=a%2Bb%3D&signature=x%2Fy%3D";
    expect(checkoutUrl(signed)).toBe(signed);
  });
  it.each(["http://buy.moonpay.com/", "https://buy.moonpay.com.evil.example/", "https://buy.moonpay.com@evil.example/", "https://buy.moonpay.com:444/", "javascript:alert(1)", ""])("refuses %s", (value) => {
    expect(() => checkoutUrl(value)).toThrow("could not be opened safely");
  });
});
