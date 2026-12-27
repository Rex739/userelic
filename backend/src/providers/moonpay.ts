/*
 * MoonPay sells XLM and USDC on Stellar for a card or bank payment. The user pays on MoonPay's own page, and MoonPay
 * sends the money straight to their wallet: neither the payment nor the identity check touches this backend.
 * Rules for the address of that page: dev.moonpay.com/widget/on-ramp/customization (url-signing, ip-matching), read 2026-12-27.
 */
import { createHmac } from "node:crypto";
import { isIPv4, isIPv6 } from "node:net";
import { toUnits } from "../amounts.ts";
import type { Config } from "../config.ts";
import { AppError, badRequest } from "../errors.ts";
import { fetchJson } from "../http.ts";
import type { FetchLike } from "../http.ts";

const PROVIDER = "moonpay";
const CODES = { XLM: "xlm", USDC: "usdc_xlm" } as const;
export type PurchaseCode = keyof typeof CODES;
/** `min` is in the asset's smallest unit (7 decimals). MoonPay may also ask for a minimum payment, by currency and country. */
export interface PurchaseOption { code: PurchaseCode; min: string; decimals: number }
const DECIMALS = 7;
const CACHE_MS = 10 * 60_000;

/** The one spelling MoonPay compares: IPv4 as it is, IPv6 lowercase and compressed. */
export function canonicalIp(raw: string): string {
  const ip = raw.replace(/^::ffff:(?=\d+\.)/i, "");
  if (isIPv4(ip)) return ip;
  if (isIPv6(ip)) return new URL(`http://[${ip.split("%")[0]}]`).hostname.slice(1, -1);
  throw badRequest("invalid_address", "could not tell where this request comes from");
}

export class MoonPayClient {
  private readonly key: string;
  private readonly secret: string;
  private readonly network: Config["network"];
  private readonly fetch: FetchLike;
  private readonly now: () => number;
  private cache: { at: number; options: PurchaseOption[] } | undefined;

  constructor(network: Config["network"], keys: { publishable: string; secret: string }, fetchFn: FetchLike, now: () => number = Date.now) {
    this.network = network;
    this.key = keys.publishable;
    this.secret = keys.secret;
    this.fetch = fetchFn;
    this.now = now;
  }

  private hmac(text: string) { return createHmac("sha256", this.secret).update(text).digest("base64"); }

  /** What can be bought now, with MoonPay's smallest amounts. */
  async options(): Promise<PurchaseOption[]> {
    if (this.cache && this.now() - this.cache.at < CACHE_MS) return this.cache.options;
    const list = await fetchJson(this.fetch, PROVIDER, "https://api.moonpay.com/v3/currencies", undefined, { retries: 1 });
    if (!Array.isArray(list)) throw new AppError(502, "provider_unavailable", "unexpected answer from moonpay", { provider: PROVIDER });
    // MoonPay's test money is not the test network's USDC, so only XLM is sold there.
    const codes: PurchaseCode[] = this.network === "mainnet" ? ["USDC", "XLM"] : ["XLM"];
    const options = codes.flatMap((code): PurchaseOption[] => {
      const c = list.find((x) => x?.code === CODES[code]);
      const min = String(c?.minBuyAmount ?? "0");
      if (!c || c.isSuspended !== false || c.metadata?.networkCode !== "stellar" || !/^\d+(\.\d{1,7})?$/.test(min)) return [];
      return [{ code, min: toUnits(min, DECIMALS).toString(), decimals: DECIMALS }];
    });
    this.cache = { at: this.now(), options };
    return options;
  }

  /** The page where this user pays. It opens only from `ip`, and the address it pays out to cannot be changed on the way. */
  checkoutUrl(o: { code: PurchaseCode; address: string; customerId: string; ip: string; returnUrl?: string }): string {
    const query = Object.entries({
      apiKey: this.key, currencyCode: CODES[o.code], walletAddress: o.address, externalCustomerId: o.customerId,
      ...(o.returnUrl ? { redirectURL: o.returnUrl } : {}), allowedIpAddress: this.hmac(canonicalIp(o.ip)),
    }).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
    const host = this.key.startsWith("pk_live_") ? "buy.moonpay.com" : "buy-sandbox.moonpay.com";
    return `https://${host}/?${query}&signature=${encodeURIComponent(this.hmac(`?${query}`))}`;
  }
}
