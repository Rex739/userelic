import type { FastifyInstance } from "fastify";
import type { Deps } from "../app.ts";
import type { FetchLike } from "../http.ts";
import { HealthResponse, responses } from "../schemas.ts";

export const PROBE_TIMEOUT_MS = 2000;
export const PROBE_CACHE_MS = 30_000;

export interface ProviderHealth { configured: boolean; reachable: boolean | null; checkedAt?: string; error?: string }
interface Probe { name: string; configured: boolean; url: string; init?: RequestInit }

const json = (body: object): RequestInit =>
  ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

function probes(c: Deps["config"]): Probe[] {
  // Templar (and the NEAR RPC used only for its account creation) is wired on mainnet with a key only (see createClients).
  const templar = c.network === "mainnet" && !!c.templarApiKey;
  return [
    { name: "horizon", configured: true, url: c.horizonUrl },
    { name: "sorobanRpc", configured: true, url: c.rpcUrl, init: json({ jsonrpc: "2.0", id: 1, method: "getHealth" }) },
    { name: "soroswap", configured: !!c.soroswapApiKey, url: c.soroswapBaseUrl },
    { name: "templar", configured: templar, url: c.templarBaseUrl },
    { name: "nearRpc", configured: templar, url: c.nearRpcUrl, init: json({ jsonrpc: "2.0", id: 1, method: "status", params: [] }) },
  ];
}

/** Reachable = any HTTP answer below 500 within the timeout. The body is never read or returned. */
async function probe(fetchFn: FetchLike, p: Probe, now: () => Date): Promise<ProviderHealth> {
  if (!p.configured) return { configured: false, reachable: null };
  try {
    const res = await fetchFn(p.url, { ...p.init, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    await res.body?.cancel().catch(() => {});
    const ok = res.status < 500;
    return { configured: true, reachable: ok, checkedAt: now().toISOString(), ...(ok ? {} : { error: `http_${res.status}` }) };
  } catch (e) {
    return { configured: true, reachable: false, checkedAt: now().toISOString(), error: (e as Error)?.name === "TimeoutError" ? "timeout" : "unreachable" };
  }
}

export function healthRoutes(app: FastifyInstance, deps: Deps) {
  // One shared in-flight/cached result per app: health cannot be used to amplify load on the providers.
  let cached: { at: number; value: Promise<Record<string, ProviderHealth>> } | undefined;
  const providers = () => {
    const t = Date.now();
    if (!cached || t - cached.at >= PROBE_CACHE_MS) {
      const value = Promise.all(probes(deps.config).map(async (p) => [p.name, await probe(deps.fetch, p, deps.now)] as const))
        .then((entries) => Object.fromEntries(entries));
      cached = { at: t, value };
    }
    return cached.value;
  };
  app.get("/v1/health", { schema: { response: responses(HealthResponse) } }, async () => ({
    ok: true, network: deps.config.network, providers: await providers(),
  }));
}
