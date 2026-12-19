# userelic backend

Fastify + Postgres (Drizzle) API for Stellar RWA swaps and Templar/Blend lending flows. The backend never holds or
sees a secret key: the user signs in their own wallet. Amounts are bigint-safe decimal-integer strings in smallest
units, with `decimals` alongside. Errors are always `{ "error": { "code", "message", "details?" } }` with snake_case codes.

## Setup

```sh
cd backend
pnpm install
docker compose up -d          # Postgres 17 on :5432
cp .env.example .env          # then edit
pnpm dev                      # migrates, syncs the asset registry, listens on PORT (default 8080)
pnpm typecheck
pnpm test                     # all test files; no network needed (PGlite + fake fetch)
```

The OpenAPI document is served at `GET /v1/openapi.json`. Every route documents its `200` response and the shared error body (`4XX`/`5XX`: `{ error: { code, message, details? } }`) so a typed client can be generated from it; response objects are open (extra fields such as provider `details` are never stripped).

## Environment variables

| Variable | Required | Meaning |
|---|---|---|
| `NETWORK` | yes | `mainnet` or `testnet` |
| `DATABASE_URL` | yes | Postgres connection string |
| `PORT` | no | default `8080` |
| `USDC_TESTNET_CONTRACT` | when `NETWORK=testnet` | Circle testnet USDC SAC contract id (`C...`) |
| `SOROBAN_RPC_URL`, `HORIZON_URL` | no | default to the public endpoints for the network |
| `SOROSWAP_API_KEY`, `SOROSWAP_BASE_URL` | no | Soroswap quotes/builds; default base `https://api.soroswap.finance` |
| `TEMPLAR_API_KEY`, `TEMPLAR_BASE_URL` | no | Templar lending, prices and positions, **mainnet only** (see [Networks](#networks)). On mainnet without a key, lending routes return 503 `provider_not_configured`; prices still work, because Templar serves them without a key. Default base `https://api.templarfi.org/v1` |
| `NEAR_RPC_URL` | no | NEAR RPC, used only for a recent block hash when creating a universal account. Default `https://rpc.mainnet.near.org` |
| `BLEND_POOLS` | no | comma-separated Blend v2 pool contract ids to inspect for RWA collateral (discovery only) |
| `CORS_ORIGINS` | no | comma-separated browser origins allowed to call the API, e.g. `https://app.example.com,http://localhost:3000`. Unset = any origin (the API is public and uses no cookies); empty = none |
| `DB_POOL_MAX` | no | Postgres pool size, default `20`. A flow sign/refresh holds one connection (and the flow's row lock) while it talks to the network, so keep this above the expected concurrent flow requests plus the worker |
| `TRUST_PROXY` | no | `true`/`1` when behind a reverse proxy, so per-IP rate limits use `X-Forwarded-For`. Default off; leave off when exposed directly, or clients can spoof their IP |

## Networks

Templar lends on NEAR mainnet against Stellar **mainnet** assets: its bridge is fixed to `stellar:mainnet`, and the
universal account derived from a `G...` key is the same on either network. So Templar (lending, prices, positions) is
wired only when `NETWORK=mainnet`. On testnet:

- `GET /v1/lending/markets`, `POST /v1/lending/account|deposit|borrow|repay|withdraw` and
  `POST /v1/flows/:id/refresh|sign` return 400 `network_unsupported` ("Templar lending is mainnet-only").
- `GET /v1/portfolio/:address` returns `lendingPositions: []` with `positionsStatus: "unsupported_network"`.
- Swaps, assets, portfolio balances and transactions work as usual against testnet.

The registry holds only the configured network's assets: each startup sync deletes rows of the other network. USDC is
always resolved by its seeded id (mainnet SAC, or `stellar:<USDC_TESTNET_CONTRACT>`), never by asset code.

## Asset registry

Every issuer in `src/registry/seed.ts` was checked against the issuer's own domain, because mainnet has many fake tokens
with well-known codes. At startup each asset is checked against the chain: a wrong contract or wrong decimals stops the
server; a contract that cannot be read only logs a warning. JQQQ is not listed: the only classic `JQQQ` with holders is
issued by an unrelated party. Add it once the fund's official contract id is known.

`GET /v1/assets` includes `notes` (issuer controls, redemption) and `minBuy` (base units; `null` when none is documented).

## Rate limits

Per IP, per minute: 60 for POST routes, 300 for other routes (counted separately). The proof-of-work routes —
`POST /v1/lending/account|deposit|borrow|repay|withdraw` and `POST /v1/flows/:id/refresh` — instead share **one**
budget of 5 per minute per IP across all of them (e.g. 3 account calls + 2 deposits use it up). Over the limit: `429`
`rate_limited`. A throttled *provider* is a
`502 provider_unavailable` with `details.status: 429`; a provider refusing our API key (401/403) is also a
`502 provider_unavailable` (with `details.status`), since it is a server misconfiguration.

## Health

`GET /v1/health` always returns 200: it reports, it does not fail. Each configured provider gets a cheap probe (an HTTP
request with a 2 s timeout, run in parallel; any answer below 500 counts as reachable). Results are cached for 30 s, so
the endpoint cannot be used to amplify load on providers. `reachable` is `null` when the provider is not configured
(Soroswap without a key; Templar and the NEAR RPC unless mainnet with a Templar key) and it is not probed.

## Endpoints

| Route | Purpose |
|---|---|
| `GET /v1/health` | liveness, network, and per provider (`horizon`, `sorobanRpc`, `soroswap`, `templar`, `nearRpc`) `{ configured, reachable, checkedAt?, error? }`; see [Health](#health) |
| `GET /v1/assets` | registry with per-route state (`live`, `unverified`, `disabled`) |
| `GET /v1/portfolio/:address` | balances, positions, valuation, open flows (see [Portfolio](#portfolio)) |
| `GET /v1/transactions/:address?limit&cursor` | activity with hashes and status |
| `POST /v1/swap/quote` | buy or sell quote |
| `POST /v1/swap/build` | unsigned XDR(s) for a quote |
| `POST /v1/swap/submit` | submit a signed XDR, wait for confirmation |
| `GET /v1/lending/markets` | Templar and Blend markets |
| `POST /v1/lending/account` | derive or create the user's Templar universal account |
| `POST /v1/lending/deposit`, `/borrow`, `/repay`, `/withdraw` | start a lending flow; returns the first thing to sign |
| `POST /v1/flows/:id/sign` | post the signature for the flow's current step |
| `GET /v1/flows/:id` | steps, statuses, hashes (never regenerates an expired message) |
| `POST /v1/flows/:id/refresh` | rebuild an expired message or transaction to sign |
| `POST /v1/liquidity/compare` | ranked exit and borrow routes for a holding |

Example:

```sh
curl -s localhost:8080/v1/swap/quote -H 'content-type: application/json' \
  -d '{"assetId":"stellar:CC64WBDGS6QQP22QTTIACYIXT3WF7BBQEYOQPLTP7GTKYY7PZ74QYGSL","side":"buy","amount":"10000000"}'
```
```json
{ "quoteId": "…", "provider": "soroswap", "network": "mainnet", "assetId": "stellar:CC64…", "side": "buy",
  "amountIn": "10000000", "amountOut": "…", "minOut": "…", "decimalsIn": 7, "decimalsOut": 7,
  "priceImpactPct": "0.12", "fees": { "platformBps": 0, "networkFeeEstimate": "variable" },
  "risk": { "level": "low", "reasons": [] }, "expiresAt": "2026-12-17T10:00:00.000Z", "status": "quoted" }
```

Then `POST /v1/swap/build {quoteId, address}` returns `signing: [{ kind: "stellar_tx", xdr, networkPassphrase, description }]`,
and `POST /v1/swap/submit {quoteId, address, signedXdr}` returns `{ transaction: { hash, status, ledger }, balances }`.
Error example: `{ "error": { "code": "invalid_amount", "message": "…" } }`.

## Portfolio

`GET /v1/portfolio/:address` degrades per holding and per section instead of failing as a whole:

```json
{ "address": "G…", "network": "mainnet",
  "holdings": [
    { "assetId": "stellar:CCW6…", "code": "USDC", "amount": "12500000", "decimals": 7, "known": true, "balanceStatus": "ok" },
    { "assetId": "stellar:CC64…", "code": "deJAAA", "amount": null, "decimals": 18, "known": true, "balanceStatus": "unavailable" } ],
  "lendingPositions": null, "positionsStatus": "unavailable",
  "positionsError": { "code": "provider_unavailable", "message": "templar is unavailable" },
  "openFlows": [],
  "valuation": { "items": [ … ], "totalUsd": "12500000", "valueDecimals": 7, "excludedFromTotal": ["stellar:CC64…"] },
  "netWorth": { "walletUsd": "12500000", "collateralUsd": null, "debtUsd": null, "netUsd": null, "complete": false, "valueDecimals": 7 } }
```

- A token balance that cannot be read is listed with `amount: null`, `balanceStatus: "unavailable"`, left out of
  `valuation.items` and the total, and named in `excludedFromTotal`. A failed read is never shown as zero.
- `positionsStatus`: `ok` (`lendingPositions` is the full list), `unavailable` (the source failed; `lendingPositions`
  is `null` — debt is unknown, never shown as empty — and `positionsError.code` says why), `not_configured` (mainnet
  without a Templar key; `null`), `unsupported_network` (testnet; `[]`).
- Each lending position also has `collateralValue`, `debtValue`, `ltvPct` (debt as a percentage of collateral value,
  rounded up) and `valuationStatus`. Values use NAV or oracle prices, never DEX quotes.
- `netWorth` is wallet + collateral - debt. `netUsd` is `null` unless every position was read and has a fresh price;
  `complete` is also `false` when a wallet holding has no fresh price.
- The Horizon account read (classic balances) is still required: if it fails the request is a 502.

## Signing model

Every response that needs the user's signature carries a `signing` entry; the backend only ever receives signatures.

- `stellar_tx`: the user signs the XDR in their wallet for the given network passphrase and posts it back
  (`/v1/swap/submit`, or `/v1/flows/:id/sign` with `{ signedXdr }`); the backend submits it and waits for confirmation.
- `sep53_message`: for Templar lending the user signs a SEP-53 message with their Stellar key. They post the wallet's
  base64 signature (`/v1/flows/:id/sign` with `{ signature }`); the backend wraps the message into a Templar
  universal-account payload and produces the `ed25519:<base58>` signature string server-side from that base64 signature.

Lending actions are flows (`account`, `deposit`, `borrow`, `repay`, `withdraw`): ordered steps, each
`pending`, `awaiting_signature`, `submitted`, `succeeded` or `failed`. A background worker advances flows waiting on the
network. `GET /v1/flows/:id` never regenerates an expired message (it is returned with `expired: true`); call
`POST /v1/flows/:id/refresh` to rebuild it.

## How a route becomes `live`

Every asset route starts `unverified`. A route becomes `live` only when `evidence/routes.json` holds a record for it
(`{ assetId, route, network, hashes, at }`) and the server is restarted (the registry syncs at startup). Create the
evidence with the round-trip script against a running server, which buys with USDC and sells the received amount back:

```sh
node scripts/roundtrip.ts --asset stellar:<contract> --address G... --usdc 1 [--server http://localhost:8080]
```

It prints each unsigned XDR; sign it in your wallet or Stellar Lab and paste the signed XDR (or `@path/to/file`, since
terminals truncate very long pasted lines). The script never touches secret keys. On mainnet it prints the network and
amounts and requires typing `YES` before each leg's submissions; testnet runs proceed without the prompt. When a build
returns several transactions (a trustline, then the swap), it asks for each signed XDR in order, then submits them in
that order and stops at the first that does not succeed. On success it appends `buy` and `sell` records with both
swap hashes.

For the Templar borrow route, run one full cycle (deposit and borrow, repay, withdraw) on mainnet:

```sh
node scripts/lending.ts --market ixlmustry-ixlmusdc.v1.tmplr.near --address G... --collateral 10 --borrow 1
```

It asks for each wallet signature and a typed `YES` before every submission, and records `borrow_templar` evidence only
after the whole cycle succeeds. The wallet needs slightly more USDC than it borrows, to cover interest and bridge fees. If
a run stops part way, continue with `--flow <id>` and/or `--from repay|withdraw`.

## Depth log

```sh
node scripts/depth.ts [--server URL] [--sizes 1,10,50,100] [--out depth.json]
```

Quotes buying each asset at each size and selling it straight back, and prints the round-trip cost. It only asks for
quotes; the server stores each one in the `quotes` table.

## Known limitations

1. New collateral. The Templar asset table maps deJAAA, deJTRSY, USTRY, CETES and USDC (ids from Templar's public
   `Templar-Protocol/contracts` repo, `docs/src/risk-parameters.md`, cited in `src/providers/templar.ts`).
   - **USTRY and CETES** (classic assets) can take new collateral: the deposit flow pays the bridge with a memo.
   - **deJAAA and deJTRSY** (Soroban tokens) cannot: deposits are refused with 400 `deposit_unsupported`, because a
     Soroban transaction cannot carry the memo the bridge needs to attribute the deposit. Their markets still work for
     borrow/repay/withdraw against collateral already in the user's Templar account (deposited by other means).
     Pending a memo-equivalent from Templar/HOT.
   - Any other Templar market (e.g. XLM, BTC collateral) has unmapped collateral (`collateralAssetId: null`) and
     cannot be used through this API.
   - The bridge deposit path for USTRY/CETES is unverified live (no round trip has been run).
2. Checked against live mainnet on 2026-12-18 (reads only): registry contracts, Templar `/markets` and `/prices`, Blend
   discovery. Still unverified live: Soroswap quotes and swaps, and every Templar call that needs a key (accounts,
   positions, bridge, prepare, relayer).
3. Blend cannot be borrowed from. The one known pool with RWA collateral and USDC (Etherfuse,
   `CDMAVJPFXPADND3YRL4BSM3AKZWCTFMX27GLLXCML3PD62HEQS5FPVAI`) is frozen by its admin, so its contract rejects borrows and
   new collateral. Such pools are listed with `state: "disabled"` and `unavailableReason`.
4. Routes stay `unverified` until the round-trip script records evidence hashes.
