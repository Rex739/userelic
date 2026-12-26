/** Format integer base units without converting financial amounts to floating-point numbers. */
export function formatUnits(value: string | null | undefined, decimals: number, maxFraction = 7): string {
  if (value == null || !/^-?\d+$/.test(value) || !Number.isInteger(decimals) || decimals < 0 || decimals > 30 || !Number.isInteger(maxFraction) || maxFraction < 0) return "Unavailable";
  const negative = value.startsWith("-");
  const digits = (negative ? value.slice(1) : value).replace(/^0+(?=\d)/, "").padStart(decimals + 1, "0");
  const whole = decimals ? digits.slice(0, -decimals) : digits;
  const allFraction = decimals ? digits.slice(-decimals) : "";
  const shown = allFraction.slice(0, maxFraction);
  const fraction = shown.replace(/0+$/, "");
  const omitted = /[1-9]/.test(allFraction.slice(maxFraction));
  const prefix = omitted ? "≈" : "";
  if (omitted && /^0+$/.test(whole) && !/[1-9]/.test(shown)) return `${negative ? "−" : ""}<${maxFraction ? `0.${"0".repeat(maxFraction - 1)}1` : "1"}`;
  return `${prefix}${negative ? "−" : ""}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${fraction ? `.${fraction}` : ""}`;
}

export function formatUsd(value: string | null | undefined, decimals: number): string {
  const formatted = formatUnits(value, decimals, 2);
  if (formatted === "Unavailable") return formatted;
  if (formatted.startsWith("<")) return "<$0.01";
  if (formatted.startsWith("−<")) return "−<$0.01";
  const approximate = formatted.startsWith("≈");
  const numeric = approximate ? formatted.slice(1) : formatted;
  const negative = numeric.startsWith("−");
  const [whole, fraction = ""] = (negative ? numeric.slice(1) : numeric).split(".");
  return `${approximate ? "≈" : ""}${negative ? "−" : ""}$${whole}.${fraction.padEnd(2, "0")}`;
}
