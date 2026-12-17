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

The OpenAPI document is served at `GET /v1/openapi.json`.

## Environment variables

| Variable | Required | Meaning |
|---|---|---|
| `NETWORK` | yes | `mainnet` or `testnet` |
| `DATABASE_URL` | yes | Postgres connection string |
| `PORT` | no | default `8080` |
| `USDC_TESTNET_CONTRACT` | when `NETWORK=testnet` | Circle testnet USDC SAC contract id (`C...`) |
| `SOROBAN_RPC_URL`, `HORIZON_URL` | no | default to the public endpoints for the network |
| `SOROSWAP_API_KEY`, `SOROSWAP_BASE_URL` | no | Soroswap quotes/builds; default base `https://api.soroswap.finance` |
| `TEMPLAR_API_KEY`, `TEMPLAR_BASE_URL` | no | Templar lending, prices and positions; without a key lending routes return 503 `provider_not_configured`. Default base `https://api.templarfi.org/v1` |
| `NEAR_RPC_URL` | no | NEAR RPC, used only for a recent block hash when creating a universal account. Default `https://rpc.mainnet.near.org` |
| `BLEND_POOLS` | no | comma-separated Blend v2 pool contract ids to inspect for RWA collateral (discovery only) |
| `TRUST_PROXY` | no | `true`/`1` when behind a reverse proxy, so per-IP rate limits use `X-Forwarded-For`. Default off; leave off when exposed directly, or clients can spoof their IP |

## Rate limits

Per IP, per minute: 60 for POST routes, 300 for other routes (counted separately). Starting a lending flow
(`/v1/lending/account|deposit|borrow|repay|withdraw`) and `POST /v1/flows/:id/refresh` are stricter, 5 per minute,
because they can cost server-side proof-of-work. Over the limit: `429` `rate_limited`. A throttled *provider* is a
`502 provider_unavailable` with `details.status: 429`.

## Endpoints

| Route | Purpose |
|---|---|
| `GET /v1/health` | liveness, network, which providers are configured |
| `GET /v1/assets` | registry with per-route state (`live`, `unverified`, `disabled`) |
| `GET /v1/portfolio/:address` | balances, positions, valuation, open flows |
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
amounts and requires typing `YES` before each submission; testnet runs proceed without the prompt. On success it appends
`buy` and `sell` records with both hashes.

## Known limitations

1. Deposits of Soroban-token collateral (deJAAA, deJTRSY) are refused with 400 `deposit_unsupported`: Soroban
   transactions cannot carry the bridge memo. Pending confirmation from Templar.
2. The Templar and Blend request shapes were built from their OpenAPI and contract sources and are unverified against the
   live services.
3. Routes stay `unverified` until the round-trip script records evidence hashes.
