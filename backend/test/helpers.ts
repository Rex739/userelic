import { buildApp } from "../src/app.ts";
import type { Deps } from "../src/app.ts";
import type { Config } from "../src/config.ts";

type Handler = (req: Request) => Response | object;

export function fakeFetch(routes: Record<string, Handler>): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const u = new URL(req.url);
    const key = `${req.method} ${u.origin}${u.pathname}`;
    const h = routes[key] ?? routes[`${req.method} ${req.url}`];
    if (!h) throw new Error(`fakeFetch: unmatched request ${key}`);
    const out = h(req);
    return out instanceof Response ? out : Response.json(out);
  }) as typeof fetch;
}

export const testConfig: Config = {
  network: "testnet",
  port: 0,
  databaseUrl: "postgres://test",
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  templarBaseUrl: "https://api.templarfi.org/v1",
  soroswapBaseUrl: "https://api.soroswap.finance",
};

// Task 2 adds testDb() and wires it in here.
export async function testApp(over: Partial<Deps> = {}) {
  const app = buildApp({
    config: testConfig,
    fetch: fakeFetch({}),
    now: () => new Date(),
    clients: {},
    ...over,
  });
  await app.ready();
  return app;
}
