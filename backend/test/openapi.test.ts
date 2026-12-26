import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { testApp, testConfig, fakeFetch } from "./helpers.ts";
import { loadConfig } from "../src/config.ts";
import { OPERATIONS } from "../src/docs.ts";
import { fetchJson } from "../src/http.ts";
import { AppError } from "../src/errors.ts";
import { parseArgs, appendEvidence, confirmYes } from "../scripts/roundtrip.ts";
import { loadEvidence } from "../src/registry/evidence.ts";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const spec = readFileSync(new URL("../../docs/superpowers/specs/2026-12-16-backend-design.md", import.meta.url), "utf8");
const start = spec.indexOf("### 9.1");
const section = spec.slice(start, spec.indexOf("###", start + 5));
// every `/v1/...` path written in the §9.1 route table; a line like "`POST /v1/lending/deposit`, `/borrow`" lists suffixes
const specPaths = new Set<string>();
for (const line of section.split("\n").filter((l) => l.startsWith("| `"))) {
  const cell = line.split("|")[1];
  const parts = [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  let base = "";
  for (const p of parts) {
    const path = p.replace(/^(GET|POST)\s+/, "");
    if (path.startsWith("/v1/")) { specPaths.add(path); base = path.slice(0, path.lastIndexOf("/")); }
    else specPaths.add(base + path);
  }
}
const toOpenApi = (p: string) => p.replace(/:(\w+)/g, "{$1}");

test("openapi.json lists every spec 9.1 route plus the extra routes", async () => {
  const app = await testApp();
  const res = await app.inject({ method: "GET", url: "/v1/openapi.json" });
  assert.equal(res.statusCode, 200);
  const paths = Object.keys(res.json().paths);
  assert.ok(specPaths.size >= 13, `parsed ${specPaths.size} spec paths`);
  for (const p of specPaths) assert.ok(paths.includes(toOpenApi(p)), `missing ${p}`);
  for (const p of ["/v1/swap/submit", "/v1/swap/build", "/v1/flows/{id}/refresh", "/v1/lending/account", "/v1/transactions/{address}"])
    assert.ok(paths.includes(p), `missing ${p}`);
  assert.ok(res.json().paths["/v1/swap/quote"].post.requestBody, "body schema documented");
  await app.close();
});

test("the 61st POST in a minute is 429 rate_limited; GETs have their own larger budget", async () => {
  const app = await testApp();
  for (let i = 0; i < 60; i++) {
    const r = await app.inject({ method: "POST", url: "/v1/swap/quote", payload: {} });
    assert.notEqual(r.statusCode, 429, `request ${i + 1}`);
  }
  const r = await app.inject({ method: "POST", url: "/v1/swap/quote", payload: {} });
  assert.equal(r.statusCode, 429);
  assert.equal(r.json().error.code, "rate_limited");
  assert.equal((await app.inject({ method: "GET", url: "/v1/health" })).statusCode, 200);
  await app.close();
});

test("GET routes allow 300 per minute", async () => {
  const app = await testApp();
  for (let i = 0; i < 300; i++) assert.equal((await app.inject({ method: "GET", url: "/v1/health" })).statusCode, 200);
  const r = await app.inject({ method: "GET", url: "/v1/health" });
  assert.equal(r.statusCode, 429);
  assert.equal(r.json().error.code, "rate_limited");
  await app.close();
});

test("stricter per-route limits still win over the defaults", async () => {
  const app = await testApp();
  const codes: number[] = [];
  for (let i = 0; i < 7; i++)
    codes.push((await app.inject({ method: "POST", url: "/v1/lending/account", payload: { address: "x" } })).statusCode);
  assert.equal(codes[5], 429);
  await app.close();
});

test("TRUST_PROXY: off by default; when on, the limit keys on X-Forwarded-For", async () => {
  const env = { NETWORK: "testnet", DATABASE_URL: "postgres://x" };
  assert.equal(loadConfig(env).trustProxy, false);
  assert.equal(loadConfig({ ...env, TRUST_PROXY: "true" }).trustProxy, true);
  const app = await testApp({ config: { ...testConfig, trustProxy: true } });
  for (let i = 0; i < 60; i++)
    await app.inject({ method: "POST", url: "/v1/swap/quote", payload: {}, headers: { "x-forwarded-for": "1.1.1.1" } });
  assert.equal((await app.inject({ method: "POST", url: "/v1/swap/quote", payload: {}, headers: { "x-forwarded-for": "1.1.1.1" } })).statusCode, 429);
  assert.notEqual((await app.inject({ method: "POST", url: "/v1/swap/quote", payload: {}, headers: { "x-forwarded-for": "2.2.2.2" } })).statusCode, 429);
  await app.close();
});

test("a provider 429 surfaces as 502 provider_unavailable with details.status 429", async () => {
  const f = fakeFetch({ "GET https://p/x": () => new Response("slow down", { status: 429 }) });
  await assert.rejects(fetchJson(f, "soroswap", "https://p/x"), (e: AppError) =>
    e.status === 502 && e.code === "provider_unavailable" && (e.details as any).status === 429 && (e.details as any).provider === "soroswap");
});

test("roundtrip: argument parsing", () => {
  const a = parseArgs(["--asset", "stellar:CABC", "--address", "GABC", "--usdc", "1", "--server", "http://x:1"]);
  assert.deepEqual(a, { asset: "stellar:CABC", address: "GABC", usdc: "1", server: "http://x:1" });
  assert.equal(parseArgs(["--asset", "a", "--address", "G", "--usdc", "2"]).server, "http://localhost:8080");
  assert.throws(() => parseArgs(["--asset", "a"]), /--address/);
  assert.throws(() => parseArgs(["--asset", "a", "--address", "G", "--usdc", "0"]), /--usdc/);
});

test("roundtrip: evidence append matches the registry format and preserves existing records", () => {
  const dir = mkdtempSync(join(tmpdir(), "ev-"));
  const file = join(dir, "routes.json");
  writeFileSync(file, "[]\n");
  appendEvidence(file, { assetId: "stellar:C1", network: "mainnet", hashes: ["aa", "bb"], at: "2026-01-01T00:00:00.000Z" });
  try {
    const list = loadEvidence(file);
    assert.deepEqual(list.map((e) => [e.assetId, e.route, e.hashes]), [["stellar:C1", "buy", ["aa", "bb"]], ["stellar:C1", "sell", ["aa", "bb"]]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("DB_POOL_MAX: default 20, configurable, validated", () => {
  const env = { NETWORK: "testnet", DATABASE_URL: "postgres://x" };
  assert.equal(loadConfig(env).dbPoolMax, 20);
  assert.equal(loadConfig({ ...env, DB_POOL_MAX: "50" }).dbPoolMax, 50);
  assert.throws(() => loadConfig({ ...env, DB_POOL_MAX: "0" }), /DB_POOL_MAX/);
});

test("roundtrip: every signing of a build is signed, confirmed once, then submitted in order", async () => {
  const { signAndSubmit } = await import("../scripts/roundtrip.ts");
  const signing = [
    { xdr: "trust", description: "Add trustline", networkPassphrase: "p" },
    { xdr: "swap", description: "Swap", networkPassphrase: "p" },
  ];
  const log: string[] = [];
  const out = await signAndSubmit(signing, {
    sign: async (r, i, n) => { log.push(`sign ${r.xdr} ${i + 1}/${n}`); return `signed-${r.xdr}`; },
    confirm: async (n) => { log.push(`confirm ${n}`); return true; },
    submit: async (x) => { log.push(`submit ${x}`); return { transaction: { hash: `h-${x}`, status: "succeeded" } }; },
  });
  assert.deepEqual(log, ["sign trust 1/2", "sign swap 2/2", "confirm 2", "submit signed-trust", "submit signed-swap"]);
  assert.equal(out.transaction.hash, "h-signed-swap");
  // a failed first transaction stops before the second is sent; a refused confirmation sends nothing
  const sent: string[] = [];
  await assert.rejects(signAndSubmit(signing, {
    sign: async (r) => r.xdr, confirm: async () => true,
    submit: async (x) => { sent.push(x); return { transaction: { hash: x, status: "failed" } }; },
  }), /ended failed/);
  assert.deepEqual(sent, ["trust"]);
  await assert.rejects(signAndSubmit(signing, {
    sign: async (r) => r.xdr, confirm: async () => false, submit: async () => { throw new Error("must not submit"); },
  }), /aborted/);
});

test("every route in openapi.json documents a 200 response schema and the shared error body", async () => {
  const app = await testApp();
  const doc = (await app.inject({ method: "GET", url: "/v1/openapi.json" })).json();
  let n = 0;
  for (const [path, item] of Object.entries<any>(doc.paths))
    for (const [method, op] of Object.entries<any>(item)) {
      n++;
      const ok = op.responses?.["200"]?.content?.["application/json"]?.schema;
      assert.ok(ok && (ok.type === "object" || ok.properties), `${method} ${path} has a 200 schema`);
      const err = op.responses?.["4XX"]?.content?.["application/json"]?.schema;
      assert.ok(err?.properties?.error?.properties?.code, `${method} ${path} documents the error body`);
    }
  assert.ok(n >= 15, `checked ${n} operations`);
  await app.close();
});

test("roundtrip: the mainnet gate proceeds only on exactly YES and fails on closed stdin", async () => {
  assert.equal(await confirmYes(async () => "YES", 2), true);
  for (const a of ["yes", "y", "", "YES ", "no"]) assert.equal(await confirmYes(async () => a, 1), false, JSON.stringify(a));
  await assert.rejects(confirmYes(async () => { throw new Error("stdin closed before an answer was given; nothing was submitted"); }, 1), /stdin closed/);
});

test("every route is explained in src/docs.ts, and no entry is left over from a removed route", async () => {
  const app = await testApp();
  const doc = (await app.inject({ url: "/v1/openapi.json" })).json();
  const routes = Object.entries<any>(doc.paths).flatMap(([path, item]) => Object.keys(item).map((m) => `${m.toUpperCase()} ${path}`));
  assert.deepEqual(routes.sort(), Object.keys(OPERATIONS).sort());
  const quote = doc.paths["/v1/swap/quote"].post;
  assert.deepEqual([quote.tags, quote.summary, quote.security], [["Trading"], "1. Get a price", undefined]);
  assert.equal(quote.requestBody.content["application/json"].schema.example.side, "buy");
  // Every request that takes a market says where its id comes from.
  for (const type of ["deposit", "borrow", "repay", "withdraw"])
    assert.match(doc.paths[`/v1/lending/${type}`].post.requestBody.content["application/json"].schema.properties.marketId.description, /GET \/v1\/lending\/markets/);
  // Exactly the routes that read the login token have a padlock.
  for (const [path, item] of Object.entries<any>(doc.paths))
    for (const op of Object.values<any>(item)) assert.equal(!!op.security, path.startsWith("/v1/me"), path);
  await app.close();
});

test("GET /docs serves the interactive page from this server only, also in view-only mode", async () => {
  const app = await testApp({ config: { ...testConfig, viewOnlyAddress: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN" } });
  const page = await app.inject({ url: "/docs/" });
  assert.equal(page.statusCode, 200);
  assert.match(page.headers["content-type"] as string, /text\/html/);
  assert.match(page.headers["content-security-policy"] as string, /default-src 'self'/);
  assert.doesNotMatch(page.body, /(src|href)="https?:/);
  assert.equal((await app.inject({ url: "/docs/static/swagger-ui-bundle.js" })).statusCode, 200);
  await app.close();
});
