import { badRequest } from "./errors.ts";

export function parseAmount(s: string): bigint {
  if (typeof s !== "string" || !/^[1-9][0-9]{0,38}$/.test(s))
    throw badRequest("invalid_amount", "amount must be a positive integer string in base units");
  return BigInt(s);
}

export function toUnits(decimal: string, decimals: number): bigint {
  const m = /^([0-9]+)(?:\.([0-9]+))?$/.exec(decimal);
  if (!m) throw badRequest("invalid_amount", "invalid decimal amount");
  const frac = m[2] ?? "";
  if (frac.length > decimals)
    throw badRequest("invalid_amount", `amount exceeds ${decimals} decimals of precision`);
  return BigInt(m[1] + frac.padEnd(decimals, "0"));
}

export function fromUnits(v: bigint, decimals: number): string {
  const neg = v < 0n;
  const s = (neg ? -v : v).toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals).replace(/0+$/, "");
  return (neg ? "-" : "") + (frac ? `${whole}.${frac}` : whole);
}

export function mulDiv(a: bigint, b: bigint, c: bigint): bigint {
  return (a * b) / c;
}

export function parseJsonExact(text: string): unknown {
  return JSON.parse(text, (_k, value, context?: { source?: string }) => {
    if (
      typeof value === "number" &&
      context?.source !== undefined &&
      /^-?[0-9]+$/.test(context.source) &&
      !Number.isSafeInteger(value)
    )
      return context.source;
    return value;
  });
}

const rawJSON = (JSON as unknown as { rawJSON(s: string): unknown }).rawJSON;

/**
 * JSON.parse that keeps every number whose JS value would not print back as its source text (integers past 2^53,
 * long fractions, exponent forms) as a JSON.rawJSON value, so JSON.stringify re-emits the provider's digits exactly.
 * Use it where a provider's JSON is replayed into something that gets signed (prepared NEAR call args).
 */
export function parseJsonRaw(text: string): unknown {
  return JSON.parse(text, (_k, value, context?: { source?: string }) =>
    typeof value === "number" && context?.source !== undefined && String(value) !== context.source
      ? rawJSON(context.source) : value);
}
