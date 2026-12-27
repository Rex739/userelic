# userelic backend

Fastify + Postgres (Drizzle) API for Stellar RWA swaps and Templar/Blend lending flows. The backend never holds or
sees a user's secret key: it creates each user's wallet through Privy, but only the user can authorize signing. Amounts are bigint-safe decimal-integer strings in smallest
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

Interactive documentation (Swagger UI) is at `/docs`, live at https://api.userelic.app/docs. The OpenAPI document behind it is served at `GET /v1/openapi.json`; the texts and examples for each route are in `src/docs.ts`. Every route documents its `200` response and the shared error body (`4XX`/`5XX`: `{ error: { code, message, details? } }`) so a typed client can be generated from it; response objects are open (extra fields such as provider `details` are never stripped).

## Environment variables

| Variable | Required | Meaning |
|---|---|---|
| `NETWORK` | yes | `mainnet` or `testnet` |
| `DATABASE_URL` | yes | Postgres connection string |
| `PORT` | no | default `8080` |
| `HOST` | no | interface to listen on, default `0.0.0.0` (all). Use `127.0.0.1` behind a reverse proxy on the same machine, so clients cannot bypass it |
| `USDC_TESTNET_CONTRACT` | when `NETWORK=testnet` | Circle testnet USDC SAC contract id (`C...`) |
| `SOROBAN_RPC_URL`, `HORIZON_URL` | no | default to the public endpoints for the network |
| `SOROSWAP_API_KEY`, `SOROSWAP_BASE_URL` | no | Soroswap quotes/builds; default base `https://api.soroswap.finance` |
| `TEMPLAR_API_KEY`, `TEMPLAR_BASE_URL` | no | Templar lending, prices and positions, **mainnet only** (see [Networks](#networks)). The key needs the `relay:submit` and `relay:read` scopes. On mainnet without a key, markets and prices still work, because Templar serves them without one; every route that opens an account or moves money returns 503 `provider_not_configured`. Default base `https://api.templarfi.org/v1` |
| `NEAR_RPC_URL` | no | NEAR RPC: a recent block hash when creating a universal account, and reads that follow a HOT withdrawal. Default `https://rpc.mainnet.near.org` |
| `PRIVY_APP_ID`, `PRIVY_APP_SECRET` | no (both or neither) | Privy login and wallet creation; use the same app id as the frontend. Without them `/v1/me` routes return 503 `provider_not_configured`. The secret is server-only |
| `MOONPAY_PUBLISHABLE_KEY`, `MOONPAY_SECRET_KEY` | no (both or neither) | Buying by card or bank; see [Card and bank payments](#card-and-bank-payments). Live keys on mainnet, test keys on testnet. The secret is server-only |
| `FUNDER_SECRET_KEY` | no | Secret key (`S...`) of the platform account that opens new users' accounts; see [Account funding](#account-funding). Use a dedicated account |
| `ACCOUNT_FUNDING_XLM` | no | starting balance per new account, default `2.5` (1 to 10) |
| `ACCOUNT_FUNDING_DAILY_LIMIT` | no | most accounts funded in any 24 hours, default `50` |
| `SETUP_FEE_ADDRESS` | no | Platform account (`G...`) that receives the wallet setup fee; it needs a USDC trustline. Unset = no fee. See [Setup fee](#setup-fee) |
| `SETUP_FEE_USDC` | no | setup fee, default `0.30` (0 to 5) |
| `BLEND_POOLS` | no | comma-separated Blend v2 pool contract ids to inspect for RWA collateral (discovery only) |
| `CORS_ORIGINS` | no | comma-separated browser origins allowed to call the API, e.g. `https://app.example.com,http://localhost:3000`. Unset = any origin (the API uses no cookies); empty = none |
| `DB_POOL_MAX` | no | Postgres pool size, default `20`. A flow sign/refresh holds one connection (and the flow's row lock) while it talks to the network, so keep this above the expected concurrent flow requests plus the worker |
| `XOXNO_MAX_DEPOSIT_USD` | no | most collateral one wallet may put in XOXNO through us, whole dollars, default `500`. `0` stops new deposits and loans; repaying and withdrawing keep working. See [XOXNO](#xoxno) |
| `VIEW_ONLY_ADDRESS` | no | account (`G...`) shown to every signed-in user while everything that moves money is refused; see [View-only mode](#view-only-mode) |
| `TRUST_PROXY` | no | `true`/`1` when behind a reverse proxy, so per-IP rate limits use `X-Forwarded-For`. Default off; leave off when exposed directly, or clients can spoof their IP |

## Networks

Templar lends on NEAR mainnet against Stellar **mainnet** assets: its bridge is fixed to `stellar:mainnet`, and the
universal account derived from a `G...` key is the same on either network. So Templar (lending, prices, positions) is
wired only when `NETWORK=mainnet`. On testnet:

- `GET /v1/lending/markets`, `POST /v1/lending/account|deposit|borrow|repay|withdraw` and
  `POST /v1/flows/:id/refresh|sign` return 400 `network_unsupported` ("lending is mainnet-only").
- `GET /v1/portfolio/:address` returns `lendingPositions: []` with `positionsStatus: "unsupported_network"`.
- Swaps, assets, portfolio balances and transactions work as usual against testnet.

The registry holds only the configured network's assets: each startup sync deletes rows of the other network. USDC is
always resolved by its seeded id (mainnet SAC, or `stellar:<USDC_TESTNET_CONTRACT>`), never by asset code.

## Deploying

For an Ubuntu server that already has Postgres, nginx and certbot. Copy this folder to the server, run
`npx pnpm@10.30.1 install --prod --frozen-lockfile`, and create `.env` readable only by its owner (`chmod 600`) with at least:

```sh
HOST=127.0.0.1        # only nginx can reach the backend
TRUST_PROXY=true      # nginx overwrites X-Forwarded-For, so it can be trusted
DATABASE_URL=postgres://userelic:<openssl rand -hex 24>@127.0.0.1:5432/userelic
```

Point the domain at the server, then run `sudo DOMAIN=api.example.com deploy/setup-server.sh`. It creates the database, a
`userelic` systemd service, an nginx site and an HTTPS certificate, and is safe to run again. The service uses
`../bin/node` when present, otherwise the system's Node, which must be version 26. After changing code or `.env`, run
`sudo systemctl restart userelic`; logs are in `journalctl -u userelic`.

## View-only mode

Fills every screen with live mainnet data, without a funded wallet and without risk. With `VIEW_ONLY_ADDRESS` set, `/v1/me`
and `/v1/me/wallet` still require a login but answer with that account (wallet status `view_only`) and create nothing.
Every other POST route returns 403 `view_only`, except quotes and route comparisons, and no background work runs.
`/v1/transactions` lists that account's payments from Horizon (`transfer`), because our database has none for it.

To run it beside the testnet server, create `.env.view` (git-ignored; its values win over `.env`) and a separate database,
because the registry holds one network at a time. Then run `pnpm dev:view` and point the frontend at port 8081:

```sh
NETWORK=mainnet
PORT=8081
DATABASE_URL=postgres://postgres:postgres@localhost:5432/userelic_mainnet
FUNDER_SECRET_KEY=
VIEW_ONLY_ADDRESS=G...   # any public account that holds the assets
```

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
| `POST /v1/me/wallet` | sign up: create the user's one Stellar wallet, or return it; see [Sign-up](#sign-up-and-wallets) |
| `GET /v1/me` | the logged-in user and wallet; 404 `user_not_found` before sign-up |
| `POST /v1/me/wallet/usdc`, `/usdc/submit` | let the wallet receive USDC; see [USDC setup](#usdc-setup) |
| `POST /v1/me/wallet/withdraw`, `/withdraw/submit` | send USDC or another classic asset out of the wallet; see [Withdrawals](#withdrawals) |
| `GET /v1/assets` | registry with per-route state (`live`, `unverified`, `disabled`) |
| `GET /v1/portfolio/:address` | balances, positions, valuation, open flows (see [Portfolio](#portfolio)) |
| `GET /v1/transactions/:address?limit&cursor` | activity with hashes and status |
| `POST /v1/swap/quote` | buy or sell quote |
| `POST /v1/swap/build` | unsigned XDR(s) for a quote |
| `POST /v1/swap/submit` | submit a signed XDR, wait for confirmation |
| `GET /v1/lending/markets` | XOXNO, Templar and Blend markets. `borrowingOpen` per market: Templar needs a key, and nothing is open in view-only mode |
| `POST /v1/lending/account` | derive or create the user's Templar universal account |
| `POST /v1/lending/deposit`, `/borrow`, `/repay`, `/withdraw` | start a lending flow; returns the first thing to sign |
| `POST /v1/flows/:id/sign` | post the signature for the flow's current step |
| `GET /v1/flows/:id` | steps, statuses, hashes (never regenerates an expired message) |
| `POST /v1/flows/:id/refresh` | rebuild an expired message or transaction to sign |
| `POST /v1/flows/:id/cancel` | stop a flow that is waiting for a signature |
| `POST /v1/lending/return` | send money left in the lending account back to Stellar; see [Recovery](#recovery) |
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

`priceImpactPct` is Soroswap's figure, except for trades routed through Stellar's own exchange (`sdex`), where that figure
is wrong: there it is the difference from the rate for one unit, read from Horizon. Above 3 the risk level is `high`.

Then `POST /v1/swap/build {quoteId, address}` returns `signing: [{ kind: "stellar_tx", xdr, networkPassphrase, description }]`,
and `POST /v1/swap/submit {quoteId, address, signedXdr}` returns `{ transaction: { hash, status, ledger }, balances }`.
If the wallet lacks the receiving asset's trustline (or owes the [setup fee](#setup-fee)), the build returns only that (`steps: ["change_trust"]`): submit it,
then quote and build again to get the swap. Soroswap does not build a swap before the trustline exists.
Error example: `{ "error": { "code": "invalid_amount", "message": "…" } }`.

## Sign-up and wallets

Wallets are created only here, never in the browser. After each Privy login the frontend calls (no body):

```sh
curl -X POST localhost:8080/v1/me/wallet -H "authorization: Bearer $PRIVY_ACCESS_TOKEN"
```
```json
{ "userId": "…", "wallet": { "id": "…", "address": "G…", "status": "activating" },
  "setupFee": { "amount": "0", "decimals": 7, "status": "none" }, "createdAt": "…" }
```

It is safe to repeat: the first call creates the wallet and later calls return the same one. A bad or expired token is
401 `unauthorized`. The wallet is owned by the Privy user with no additional signer, so signing happens in the frontend
through Privy. "One wallet per user" means per Privy account: a person with two Google accounts can have two.

`wallet.status` is `activating` (the platform is opening the account) or `unfunded` (the user has to send XLM to it) until
the account is open on the Stellar network, then `active`; poll `GET /v1/me`.
Until then building a swap returns 400 `account_not_found`. The other routes still take an address and do not require a
login.

### Account funding

A Stellar address does not exist until it receives XLM. With `FUNDER_SECRET_KEY` set, the background worker opens each
signed-up user's account from the platform's own account (up to 20 per transaction, normally within about 15 s). Without
it, users open their own: see [Self-funded wallets](#self-funded-wallets).

- The default 2.5 XLM covers the 1 XLM minimum, 0.5 XLM for each of two trustlines (USDC and one classic asset), and
  0.5 XLM for fees and one more trustline. It is the user's XLM: they can move whatever is above the minimum.
- `ACCOUNT_FUNDING_DAILY_LIMIT` caps what fake sign-ups can cost; users above it wait. `0` pauses funding.
- Each user is paid at most once. `users.funding_stroops` records what was paid, for charging it back later.
- Keep only a few days' worth of XLM in the funder account, and run one server instance per funder key. A low balance,
  a reached limit or a failed transaction is logged as a warning and retried every minute. Until it recovers, waiting
  users are `unfunded` instead of `activating`, so they can open their own wallet; whoever pays first opens it.

### Self-funded wallets

Used when there is no funder account, or it cannot pay. No platform money is needed. The user sends XLM to `wallet.address`, which opens the account; `GET /v1/me` notices it and
the status turns `active`. `POST /v1/me/wallet/setup` (bearer token, no body) then returns one `stellar_tx` that turns on
USDC and converts the spare XLM on Stellar's own exchange. Sign it and send it to `POST /v1/me/wallet/setup/submit` as
`{ signedXdr }`. The same call converts XLM from later deposits.

- A first deposit is at least 5 XLM; `missing` says how much more is needed. 5 XLM stays in the wallet, or more when it
  holds many assets, so that 2 XLM is always free for fees.
- The transaction fails as a whole, converting nothing, when the price falls more than 1% below the one shown.
- `receive` is `null` when there is no route, or when the amount would move the price more than 3%. USDC can still be
  turned on then.
- Users who opened their own account owe no setup fee.

### USDC setup

A wallet cannot receive USDC until its owner signs a trustline once. When `wallet.status` is `active`, and before showing
a deposit address, call `POST /v1/me/wallet/usdc` (bearer token, no body). It returns `{ ready: true, signing: [] }` when
nothing is needed, otherwise one `stellar_tx` to sign and send to `POST /v1/me/wallet/usdc/submit` as `{ signedXdr }`.
Before the account is open it is 409 `wallet_not_active`.

### Withdrawals

`POST /v1/me/wallet/withdraw` with `{ assetId, amount, destination, memo?: { type: "text" | "id", value } }` returns one
`stellar_tx` to sign and send to `POST /v1/me/wallet/withdraw/submit` as `{ signedXdr }`. It is refused with a reason
before signing when the destination does not exist (`destination_not_found`), has not enabled the asset
(`destination_cannot_receive`) or requires a memo (`memo_required`). Soroban tokens (deJAAA, deJTRSY) are 400
`withdraw_unsupported`: sell them for USDC first.

### Setup fee

With `SETUP_FEE_ADDRESS` set, a user whose account the platform paid to open pays a one-off USDC fee before their first
buy. `GET /v1/me` shows it (`setupFee.status`: `none`, `due`, `paid`) so the frontend can disclose it beforehand.

- `POST /v1/swap/build` returns the fee on its own, or together with a missing trustline in one signature, with
  `setup_fee` in `steps` and the amount in `setupFee`. Submit it, then quote and build again to get the swap.
- The purchase and the fee must both be affordable, or the build is 400 `insufficient_balance` and nothing is charged.
- It is charged once. While a payment is being confirmed the build is 409 `setup_fee_pending`.
- If the fee address does not exist or cannot hold USDC, the fee is skipped rather than blocking purchases.
- Outside wallets, and wallets the platform did not pay for, owe nothing.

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
  is `null` — debt is unknown, never shown as empty — and `positionsError.code` says why), `not_configured` (no lender
  is set up; `null`), `unsupported_network` (testnet; `[]`).
- `positionsFrom` names the lenders read: `xoxno`, and `templar` with a key. If any of them fails, the list is `null`.
- Each lending position has its lender in `provider`, and `collateralValue`, `debtValue`, `ltvPct` (debt as a percentage of collateral value,
  rounded up) and `valuationStatus`. Values use NAV or oracle prices, never DEX quotes.
- `netWorth` is wallet + collateral - debt. `netUsd` is `null` unless every position was read and has a fresh price;
  `complete` is also `false` when a wallet holding has no fresh price.
- The Horizon account read (classic balances) is still required: if it fails the request is a 502.

### Value history

`GET /v1/me/portfolio/history?range=week|month|year|all` (owner only) returns what the portfolio was worth over time. The
past cannot be looked up, so the server records each open wallet about every 6 hours (`src/portfolio/history.ts`, table
`portfolio_snapshots`), starting with the first deploy that has it. Nothing is recorded while any price, balance or loan is
unknown, so an outage leaves a gap instead of a false drop. Not recorded in view-only mode. One wallet is read every 5
seconds, enough for about 4,000 wallets; each read makes several requests to the Stellar RPC.

## Card and bank payments

With MoonPay keys, users can buy XLM or USDC on MoonPay's page, which sends it straight to their wallet. MoonPay takes the
payment, checks the buyer's identity and handles refunds. A payment needs no webhook here: the money shows up on Stellar
like any other deposit, and opens a new wallet the same way.

1. Open a MoonPay business account and complete its review. Copy the keys from Developers > API Keys.
2. On a testnet server, set the test keys and make a test purchase (test money; XLM only).
3. Set the live keys. MoonPay must also approve the website's domain.

- The payment page opens only from the IP address that asked for it (MoonPay's rule). Behind a proxy, `TRUST_PROXY` must be
  on, or every user is refused. The API must be reachable over IPv4 only, like MoonPay's page; otherwise users with both kinds of
  address can be refused. iCloud Private Relay and VPNs that change address can also cause it.
- After paying, users return to `/wallet` on the site they came from if `CORS_ORIGINS` lists it by name.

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

Loan actions and flow changes for a wallet created by our sign-up need its owner's login (`Authorization: Bearer`), so
nobody can start an action that the app would then offer to the owner. Outside wallets are identified by address only.

### XOXNO

[XOXNO Lending](https://github.com/XOXNO/rs-lending-xlm) runs on Stellar, so it needs no key, bridge or lending account:
each action is one contract call the user signs (`src/providers/xoxno.ts`, `src/flows/xoxno.ts`). We offer USDC loans
against USTRY and CETES. `marketId` is `xoxno:<collateral contract>`.

- Each collateral asset gets its own XOXNO account, opened by the first deposit, so loans never share collateral. A wallet
  with any other XOXNO position is refused, and its portfolio shows `unavailable`, rather than hiding a debt.
- Limits, checked before signing: `XOXNO_MAX_DEPOSIT_USD` per wallet over all XOXNO markets, our 50% loan-to-value (XOXNO
  itself allows 60%), its minimum collateral (about $8.34) and the USDC it has left to lend.
- Risks to show users: XOXNO is new and small, and one key can change it with about a minute's notice (read on
  2026-12-27). That is why the limit exists.
- A first deposit costs 0.26 to 0.48 XLM in network fees. A new account's 2.5 XLM leaves 0.5 once it holds USDC and one
  other asset, so raise `ACCOUNT_FUNDING_XLM` before opening this to users.
- The public Stellar RPC limits requests; a portfolio read makes several. Set `SOROBAN_RPC_URL` to a paid one in production.

### Recovery

A failed or cancelled flow can leave money in the user's lending account, for example when collateral arrived but the loan
was refused. The portfolio lists it as `idleFunds` (`null` when it could not be read), read from the account itself, so it
does not matter what went wrong. It can be sent back with `POST /v1/lending/return` `{ address, assetId }`, or used by
`deposit`, `borrow` and `repay` with `fromAccount: true`, which skips the bridge. Both are 409 `flow_in_progress` while
another action is open. A full repayment also leaves its small surplus there.

## How a route becomes `live`

Every asset route starts `unverified`. A route becomes `live` only when `evidence/routes.json` holds a record for it
(`{ assetId, route, network, hashes, at }`) and the server is restarted (the registry syncs at startup). Create the
evidence with the round-trip script against a running server, which buys with USDC and sells the received amount back:

```sh
node scripts/roundtrip.ts --asset stellar:<contract> --address G... --usdc 1 [--server http://localhost:8080]
```

It prints each unsigned XDR; sign it in your wallet or Stellar Lab and paste the signed XDR (or `@path/to/file`, since
terminals truncate very long pasted lines). The script never touches secret keys. On mainnet it prints the network and
amounts and requires typing `YES` before each leg's submissions; testnet runs proceed without the prompt. A missing
trustline is signed and submitted first, then the script quotes again for the swap. On success it appends `buy` and `sell` records with both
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
   - Templar's own bridge lists only XLM and USDC on Stellar, so the collateral assets go through the HOT bridge
     (`src/providers/hot.ts`). `TemplarClient.bridgeTokens` picks the bridge per asset; markets show it as
     `collateralBridge.via`.
   - In: the user signs one call to HOT's Stellar contract, valid for about a minute because the contract refuses old
     deposits. HOT then credits the lending account.
   - Out: the user signs a message that HOT carries out, then HOT pays on Stellar. The first time, one more signature
     allows their Stellar key to do this. A withdrawal counts as done only when HOT's contract on Stellar says so.
   - HOT pays the NEAR fees and charges nothing; the user pays Stellar's network fee (about 0.03 XLM) for a deposit.
   - Any other Templar market (e.g. XLM, BTC collateral) has unmapped collateral (`collateralAssetId: null`) and
     cannot be used through this API.
   - No bridge deposit or withdrawal of ours has been run live. HOT's formats were checked against real mainnet
     transactions and by simulation.
2. Checked against live mainnet on 2026-12-18 (reads only): registry contracts, Templar `/markets` and `/prices`, Blend
   discovery. Still unverified live: Soroswap quotes and swaps, and every Templar call that needs a key (accounts,
   positions, bridge, prepare, relayer).
3. Blend cannot be borrowed from. The one known pool with RWA collateral and USDC (Etherfuse,
   `CDMAVJPFXPADND3YRL4BSM3AKZWCTFMX27GLLXCML3PD62HEQS5FPVAI`) is frozen by its admin, so its contract rejects borrows and
   new collateral. Such pools are listed with `state: "disabled"` and `unavailableReason`.
4. XOXNO has not been used with real money by us. On 2026-12-27 deposits of USTRY and CETES and a USDC borrow built by
   this code were accepted in simulation on mainnet. Repayment and withdrawal reached the contract but were not completed,
   for want of a suitable account.
5. Routes stay `unverified` until the round-trip script records evidence hashes.
