# Userelic backend: design

Date: 2026-12-16. Owner: backend developer. Source brief: "userelic technical research brief"
(15 Dec 2026, Stellar Hacks: Full Orbit), referred to below as "the brief".

## 1. Intent

Userelic lets a person with a Stellar wallet put about $1 of USDC into a real tokenized
real-world asset (RWA), then either borrow USDC against it or exit by selling or redeeming.
The frontend (built by the teammate) shows the screens; this backend does everything behind
them: finds assets and routes, quotes, builds unsigned transactions and signing payloads,
tracks multi-step operations, and values portfolios.

Why: a hackathon entry judged on real assets at real scale. The value is that every action
shown actually works on mainnet, with transaction hashes as proof, and that anything not yet
proven is shown as unavailable rather than faked.

## 2. Goals

1. Real $1 round trip: quote, build, user-signed buy of an RWA token with USDC on mainnet,
   then the reverse sale, both hashes recorded.
2. Quotes at 1, 10, 50 and 100 USDC for every eligible asset, buy and sell, logged.
3. Borrow USDC against an RWA through Templar from a Stellar-only wallet: deposit collateral,
   borrow, receive USDC on Stellar, repay, withdraw collateral, collateral back on Stellar.
4. Portfolio for a Stellar address: wallet balances, Templar positions (collateral, debt),
   valuation, activity.
5. Liquidity comparison: for a holding, rank sell, borrow and redeem routes by USDC received,
   cost, time to settle and risk.
6. Every capability present in the API; each route carries an availability flag that reflects
   verified support.

## 3. Non-goals

- Custody. The backend never holds, receives or derives user keys, and never signs for users.
- A lending protocol of our own, or a new token.
- Logins of our own. Privy handles login. *(Changed 2026-12-22: sign-up creates the user's wallet in the backend, see
  9.4. Every other route still identifies a user by the Stellar address they present.)*
- KYC. Issuer and jurisdiction eligibility is shown, not enforced, except where a venue enforces it.
- The frontend.

## 4. Anti-goals (failure even if it "works")

- Claiming a transaction succeeded before it is confirmed on chain.
- Showing a route as available when it has not been verified end to end.
- Floating-point amounts anywhere. Amounts are integer strings in the token's smallest unit.
- Valuing collateral from DEX prices. DEX quotes measure exit depth; values come from NAV or oracle prices.
- Sending money twice on a retry.
- Labelling testnet or staging assets as real investments.

## 5. Constraints

- Five-day sprint that started 15 Dec 2026; the backend must be demoable by 19 Dec.
- External credentials the user must obtain: a Soroswap API key (`sk_…`), a Templar partner API key
  with `relay:submit` and `relay:read` scopes, and a funded mainnet Stellar wallet for the round trip.
  None of them is in the repo.
- Separate server (decided). TypeScript on Node with Fastify (decided). Postgres (decided).
- The development machine has little free disk and a slow connection: keep dependencies lean.
- The repo is shared with the frontend developer; backend code lives in `backend/` (builder's call,
  see 10).

## 6. Approaches considered

| Approach | Trade-offs | Outcome |
|---|---|---|
| TypeScript, Fastify, Postgres, one long-running server | Official Stellar, Soroswap and Templar tooling is TypeScript or HTTP; schema-validated routes give an OpenAPI document for the frontend; a long-running process can follow bridge transfers that take minutes | **Chosen** (user picked TypeScript/Fastify; changed the database from SQLite to Postgres) |
| TypeScript, Hono, serverless with hosted Postgres | Scales cheaply, but functions stop after seconds and bridge tracking needs a separate worker anyway | Rejected |
| Rust with Axum | No Soroswap or NEAR Intents SDKs; clients would be hand-written | Rejected |

## 7. How users sign (key finding)

Everything the user signs comes from their Stellar wallet (Freighter or another wallet through
Stellar Wallets Kit). There are two kinds of payload:

1. **Stellar transaction XDR**, signed with the wallet's sign-transaction call. Used for Soroswap
   swaps and for sending collateral to the bridge.
2. **SEP-53 message**, signed with the wallet's sign-message call. Used for Templar actions:
   Templar "universal accounts" accept a SEP-53 credential (a Stellar key) and Templar's relayer
   pays NEAR gas. The user never needs a NEAR wallet or NEAR tokens.

The API returns a `signing` object with `kind: "stellar_tx" | "sep53_message"` and the payload;
the frontend asks the wallet to sign it and posts the result back. The backend submits it and
reports the confirmed outcome.

## 8. Integrations

### 8.1 Stellar network
- Stellar RPC for simulation, submission, contract reads and token balances; Horizon for classic
  balances, trustlines and payment history.
- At start-up, verify each registry asset: the contract exists, its decimals, and for classic assets
  that the SAC address derives from the code and issuer.

### 8.2 Soroswap (buy and sell)
- API at `https://api.soroswap.finance`, key required. Flow: `POST /quote` (exact input),
  `POST /quote/build` with the user's address returns unsigned XDR, user signs, `POST /send`
  or direct RPC submission, then confirm and re-read balances.
- Show route, expected output, minimum received, fees and price impact from the quote.
- Quotes expire; the API returns `expiresAt` and refuses to build from an expired quote.

### 8.3 Templar (borrow, through NEAR Intents)
API base `https://api.templarfi.org/v1`, header `X-API-Key`. OpenAPI documents at
`https://api.templarfi.org/docs/{markets,lending,bridge,relayer,swaps,compliance}.yaml`.

Flow for a Stellar-only user:
1. Derive their universal-account id from the SEP-53 credential: `GET /relay/universal-account`.
2. If it does not exist, create it: `POST /relay/submissions` with `kind: ua_create` and the
   SEP-53-signed payload (the parameters to sign come from the relayer's universal-account config).
3. Deposit collateral: `GET /bridge/deposit/address?chain=stellar:mainnet&depositMode=MEMO` for the
   account; build a Stellar payment of the RWA token to that address with the memo; user signs;
   follow `GET /bridge/deposit/status` until credited.
4. Borrow: `POST /lending/borrow/prepare` with `authMethod: universal` returns ordered NEAR
   actions; for each, read `…/keys/{keyId}/execution-parameters`, have the user sign the SEP-53
   message, submit with `kind: ua_execute`. Pass `storage_deposit_contracts` when the relayer
   reports storage is needed.
5. USDC to Stellar: `POST /bridge/withdraw/prepare` (fee from `GET /bridge/withdraw/estimate`),
   signed and submitted the same way; follow `GET /bridge/withdraw/status`.
6. Repay (`/lending/borrow/repay/prepare`) and withdraw collateral
   (`/lending/borrow/collateral/withdraw/prepare`) mirror steps 4 and 5.
- Market data, positions and oracle prices: `GET /markets`, `/markets/{id}`,
  `/accounts/{id}/positions`, `/prices`.
- Every relayer submission needs an `Idempotency-Key`. Reuse the same key on retry; never a new
  one for the same step. A `202` means still pending, not failed.
- Documented markets with Stellar collateral and Stellar USDC (7 decimals): deJAAA (18 decimals,
  two markets), deJTRSY (18), USTRY (7), CETES (7). Read limits and liquidity live before every
  loan; the brief notes deJAAA was near full utilisation and deJTRSY had no supply in October.

### 8.4 Blend
Discovery only for the sprint: list pools and reserves, flag any RWA reserve with USDC
borrowable. The brief found no compatible pool, so the route ships as unavailable unless discovery
finds one. If one appears, borrowing uses the pool's `submit` call with user-signed XDR.

### 8.5 Prices and valuation
- Value from NAV or oracle: Templar `/prices` (RedStone fundamental feeds for deJAAA and
  deJTRSY) first; mark a value stale beyond its feed's maximum age.
- Compare NAV with the best sell quote and show the gap as exit cost, not as value.
- Issuer redemption appears as a route with its minimum, settlement time and eligibility; it is
  informational unless a working redemption API is verified.

## 9. Backend shape

### 9.1 API
Base path `/v1`. JSON. Amounts are decimal-integer strings in smallest units, with `decimals`
alongside. Every response that leads to an action carries: `provider`, `network`, `assetId`
(canonical, see 9.3), amounts, `fees`, `risk`, `expiresAt`, `signing` (if the user must sign),
`status`, and on failure an `error` with a stable `code`.

| Method and path | Purpose |
|---|---|
| `POST /v1/me/wallet` | Sign up: create the logged-in user's one Stellar wallet, or return it |
| `POST /v1/me/wallet/usdc`, `/usdc/submit` | One-off trustline so the wallet can receive USDC |
| `POST /v1/me/wallet/withdraw`, `/withdraw/submit` | Send a classic asset out of the user's wallet |
| `GET /v1/me` | The logged-in user and their wallet |
| `GET /v1/assets` | Registry with capabilities and availability per route |
| `GET /v1/portfolio/:address` | Balances, positions, valuation, open flows |
| `GET /v1/transactions/:address` | Activity with hashes and confirmed status |
| `POST /v1/swap/quote` | Buy or sell quote |
| `POST /v1/swap/build` | Unsigned XDR for a quote |
| `POST /v1/swap/submit` | Submit signed XDR, wait for confirmation, record it |
| `GET /v1/lending/markets` | Templar and Blend markets with live limits |
| `POST /v1/lending/account` | Derive or create the user's Templar account |
| `POST /v1/lending/deposit`, `/borrow`, `/repay`, `/withdraw` | Start a lending flow; returns the first thing to sign |
| `POST /v1/flows/:id/sign` | Post a signature for the flow's current step |
| `GET /v1/flows/:id` | A flow's steps, statuses and hashes |
| `POST /v1/liquidity/compare` | Ranked exit and borrow routes for a holding |
| `GET /v1/health` | Liveness, plus reachability of each provider |

The OpenAPI document is generated from the route schemas and served at `/v1/openapi.json`, so the
frontend can generate a typed client.

### 9.2 Flows
A lending action is a flow: an ordered list of steps (sign, submit, wait for bridge credit,
and so on), each with a status (`pending`, `awaiting_signature`, `submitted`, `succeeded`,
`failed`) and its transaction hash or submission id. A background worker in the same process
advances flows that are waiting on the network. Each step's idempotency key is stored before
anything is sent, so restarts and retries never duplicate a transfer.

### 9.3 Asset registry
Canonical id: `stellar:<contract id>` (classic assets are referred to through their Stellar Asset
Contract), with issuer, code, decimals, provider, exposure, minimums, legal notes and per-route
capability (`buy`, `sell`, `borrow_templar`, `borrow_blend`, `redeem`), each `live`, `unverified`
or `disabled`, with evidence (transaction hashes) for `live`. Seeded from the brief:

- deJAAA `CC64WBDGS6QQP22QTTIACYIXT3WF7BBQEYOQPLTP7GTKYY7PZ74QYGSL`
- deJTRSY `CBI7UCH5KGSVQRO5H4SUCZUTZABCITZLRHQQZTWL2TK4RZ72TAR6IHRV`
- USDC `CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75`
- USTRY, CETES, TESOURO from issuer `GCRYUGD5NVARGXT56XEZI5CIFCQETYHAPQQTHO2O3IQZTHDH4LATMYWC`
- JQQQ, USDY and WisdomTree funds as `unverified` until a route is proven.

A route becomes `live` only through a recorded successful round trip (see 11).

### 9.4 Data
Postgres through Drizzle, with SQL migrations in the repo. Tables:
- `assets`: the registry above, including capability state and evidence.
- `quotes`: every quote fetched (asset, side, size, output, fees, impact, provider, time),
  for the depth log the brief asks for.
- `flows` and `flow_steps`: lending and multi-step operations, with idempotency keys,
  payloads to sign, hashes and outcomes.
- `transactions`: every submission the backend made on a user's behalf, by address, with chain,
  hash and confirmed status.

Local development uses Postgres in Docker; the deployed server uses a hosted Postgres.

### 9.5 Configuration and secrets
Environment variables only (`.env` locally, never committed): database URL, network (`mainnet`
or `testnet`), RPC and Horizon URLs, Soroswap key, Templar key. The server refuses to start on
mainnet without explicit `NETWORK=mainnet`.

### 9.4 Sign-up and wallets (added 2026-12-22)
Wallets are created only by the backend, so sign-ups are recorded in one place and each user has exactly one wallet.

- The frontend logs in with Privy and calls `POST /v1/me/wallet` with the Privy access token as a bearer token.
- The backend verifies the token and creates a Stellar wallet through Privy's API, **owned by the user** and with no
  additional signer. The backend cannot sign with it, so the no-custody rule in section 3 stands.
- One wallet per Privy user, enforced twice: unique columns in `users`, and Privy's app-wide unique `external_id`.
- Rejected: wallets controlled by a backend key (custody; a backend breach could drain every wallet), and wallets
  created in the browser (sign-ups and uniqueness could not be enforced in one place).
- The platform opens each account with its own XLM (2.5 by default, capped per day) from a dedicated funder key. That
  key is the platform's, not a user's. Chosen over sponsored reserves, which keep the XLM ours but need a user signature
  at sign-up and a platform-paid fee on every later transaction.
- The cost is recovered by a one-off USDC setup fee (0.30 by default) that the user signs before their first buy. It is
  charged at the first buy, not at the deposit, because the backend cannot take money from a user's wallet.

## 10. Calls made by the designer (check these)

- Backend in `backend/` of the shared repo, with its own `package.json`.
- Drizzle for schema and migrations; Postgres in Docker locally, a hosted Postgres in deployment.
- Templar is the primary borrow route; Blend is discovery-only for the sprint.
- Templar `/prices` is the primary valuation source; DEX quotes are exit costs only.
- No user authentication: the API is public, rate limited per IP, and only ever returns data that
  is public on chain or payloads the user must sign themselves.
- Transactions are submitted by the backend (not the frontend) so every hash is recorded.
- Swap build returns a `changeTrust` transaction on its own when the wallet lacks a trustline; the client then quotes again. If the asset's issuer
  requires authorisation (`AUTH_REQUIRED`) and the wallet is not authorised, buy is refused with
  `error.code = "issuer_authorization_required"` and the asset's buy route shows as unavailable for
  that wallet.
- Flow boundaries: `/borrow` = optional collateral deposit through the bridge, borrow, then bridge the
  USDC back to Stellar. `/repay` = bridge USDC from Stellar to the user's Templar account, then repay.
  `/withdraw` = withdraw collateral from the market, then bridge it back to Stellar. `/deposit` =
  collateral deposit only. Each is one flow with ordered steps.
- Valuation without a verified NAV or oracle feed shows `value: null` with `valuationStatus:
  "unavailable"`; such holdings are excluded from totals (and the total says so). CETES and TESOURO
  are never converted to USD without an FX source, which this sprint does not add.
- Route evidence lives in a committed file (`backend/evidence/routes.json`: route, hashes, date).
  The server loads it at start-up into the `assets` table, so `live` status reaches every deployment
  without writing to the production database from a laptop.

## 11. Testing and evidence

- Unit tests for amount maths, ranking, registry rules and flow state changes.
- Integration tests against recorded provider responses (no network), including Templar `202`
  and retry cases and Soroswap expired quotes.
- A live smoke script, run by hand with the user's own wallet, that performs the $1 buy and sell
  and one Templar borrow cycle, writing hashes to an evidence file and promoting routes to `live`.
- The brief's backend checklist is the acceptance list.

## 12. Priorities and open items (defaults taken when the user said "start working")

- Order of work: (1) server skeleton, registry, Postgres; (2) Soroswap quotes, build, submit,
  $1 round trip; (3) portfolio and transactions; (4) liquidity comparison; (5) Templar flows;
  (6) Blend discovery. Templar is marked `live` only after a real cycle succeeds.
- API keys: not yet confirmed. Everything is built and tested against recorded or mocked provider
  responses, so work does not wait on keys.
- Budget: not yet confirmed. No mainnet transaction is sent without the user's explicit go-ahead
  each time; the backend never holds the wallet's key.

## 13. Left to the builder

Hosting provider, exact retry and polling intervals, rate limits, logging format, package
choices beyond those named, and the internal module layout.
