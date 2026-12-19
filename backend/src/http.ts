import { StrKey } from "@stellar/stellar-sdk";
import { AppError, badRequest, providerUnavailable } from "./errors.ts";
import { parseJsonExact } from "./amounts.ts";

export type FetchLike = typeof fetch;

export async function fetchJson(
  fetchFn: FetchLike,
  provider: string,
  url: string,
  init?: RequestInit,
  opts: { timeoutMs?: number; retries?: number; onStatus?: (status: number) => void; parse?: (text: string) => unknown } = {},
): Promise<unknown> {
  const { timeoutMs = 10000, retries = 0 } = opts;
  const method = (init?.method ?? "GET").toUpperCase();
  const attempts = method === "GET" ? retries + 1 : 1;
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    let res: Response;
    try {
      const timeout = AbortSignal.timeout(timeoutMs);
      res = await fetchFn(url, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout });
    } catch (e) {
      if ((e as Error)?.name === "FakeFetchUnmatched") throw e;
      last = providerUnavailable(provider, e);
      continue;
    }
    const text = await res.text().catch(() => "");
    if (res.status >= 500) {
      last = providerUnavailable(provider);
      continue;
    }
    if (res.status === 429) {
      // The provider is throttling us; that is not the client's mistake, so it is a 502 rather than a 4xx.
      last = new AppError(502, "provider_unavailable", `${provider} is rate limiting requests`, { provider, status: 429 });
      continue;
    }
    if (res.status === 401 || res.status === 403) {
      // Our credentials (API key) were refused: a server misconfiguration, never the client's fault. Not retried.
      throw new AppError(502, "provider_unavailable", `${provider} refused our credentials`, { provider, status: res.status });
    }
    if (!res.ok) {
      let body: unknown = text;
      try { body = parseJsonExact(text); } catch { /* keep raw text */ }
      throw new AppError(res.status === 404 ? 404 : 400, "provider_rejected",
        `${provider} rejected the request`, { provider, status: res.status, body });
    }
    opts.onStatus?.(res.status);
    try {
      return (opts.parse ?? parseJsonExact)(text);
    } catch {
      last = providerUnavailable(provider);
    }
  }
  throw last;
}

export const isStellarAccount = (s: string) => StrKey.isValidEd25519PublicKey(s);
export const isContractId = (s: string) => StrKey.isValidContract(s);

export function assertAddress(s: string): string {
  if (typeof s !== "string" || !(isStellarAccount(s) || isContractId(s)))
    throw badRequest("invalid_address", "expected a Stellar G... account or C... contract address");
  return s;
}
