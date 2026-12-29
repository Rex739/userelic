/**
 * Amounts from the API are integer strings in a token's smallest unit. They stay strings or bigints until they are
 * displayed: converting them to a JavaScript number would lose digits.
 */

const DECIMAL = /^(\d+)(?:\.(\d*))?$|^\.(\d+)$/;

/** "1.5" with 7 decimals -> 15000000n. Undefined when the text is not a positive amount the token can represent. */
export function parseUnits(text: string, decimals: number): bigint | undefined {
  const match = DECIMAL.exec(text.trim());
  if (!match) return undefined;
  const fraction = match[2] ?? match[3] ?? "";
  if (fraction.length > decimals) return undefined;
  const units = BigInt((match[1] ?? "0") + fraction.padEnd(decimals, "0"));
  return units > 0n ? units : undefined;
}

/** 15000000 with 7 decimals -> "1.5": exact, without grouping. Use it to fill inputs. */
export function unitsToDecimal(units: bigint | string, decimals: number): string {
  const digits = BigInt(units).toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

/** For display: grouped, and cut (never rounded up) to `maxFraction` places, so nobody is shown more than they have. */
export function formatUnits(units: bigint | string, decimals: number, { minFraction = 0, maxFraction = 4 } = {}): string {
  const [whole = "0", fraction = ""] = unitsToDecimal(units, decimals).split(".");
  const shown = fraction.slice(0, maxFraction).replace(/0+$/, "").padEnd(minFraction, "0");
  if (BigInt(units) > 0n && whole === "0" && !/[1-9]/.test(shown)) return `<0.${"0".repeat(maxFraction - 1)}1`;
  return `${BigInt(whole).toLocaleString("en-US")}${shown ? `.${shown}` : ""}`;
}

export function formatUsd(units: bigint | string, decimals: number): string {
  const text = formatUnits(units, decimals, { minFraction: 2, maxFraction: 2 });
  return text.startsWith("<") ? `<$${text.slice(1)}` : `$${text}`;
}

/** For amounts that can be below zero. `plus` also marks a gain. */
export function formatSignedUsd(units: bigint, decimals: number, { plus = false } = {}): string {
  return units < 0n ? `−${formatUsd(-units, decimals)}` : `${plus && units > 0n ? "+" : ""}${formatUsd(units, decimals)}`;
}

/** Share of a total with one decimal, e.g. "33.3%". */
export function formatShare(part: bigint, total: bigint): string {
  if (total <= 0n) return "—";
  return `${Number((part * 1000n) / total) / 10}%`;
}
