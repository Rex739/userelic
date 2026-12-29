# userelic

**Discover and manage tokenized real-world assets on Stellar, and explore ways to access liquidity.** userelic is intended for people who want a single interface for finding RWA tokens, viewing their holdings and comparing potential ways to sell or borrow against them. It uses third-party trading and lending infrastructure; userelic is not the issuer or operator of those protocols.

**Live application:** [userelic.app](https://userelic.app)

For Stellar Hacks: Full Orbit, the project addresses the ’26 Mixtape areas **Real assets, at scale** (tokenized assets on Stellar) and **More to plug into** (integrating existing trading and lending infrastructure).

## User journey and current status

A user signs in with Google through Privy, opens and funds a Stellar wallet, browses assets in Explore, and reviews a quote and risks before a potential purchase. Overview shows holdings and recent activity; Wallet provides deposit and withdrawal screens. Liquidity compares potential routes, and Borrow shows markets and a collateral/loan form.

**Implemented and verified locally:** the frontend implements these screens and has passing unit tests for amounts, validation, portfolio summaries, trade orchestration and lending flow handling. The separately inspected backend checkout includes fixture-based tests for its API and providers. These checks do **not** prove that a live transaction succeeded.

**Implemented, not verified end to end:** wallet provisioning and signing, account funding and USDC setup, live quotes and buy/sell transactions, withdrawals, and the Templar deposit/borrow/repay/withdraw flow. Screens and API clients exist, but no completed on-chain userelic transaction was available to verify. The team is awaiting a Templar API key. A displayed quote, market rate or liquidity figure is not proof that a user is eligible or that a transaction will complete.

**Unavailable or limited:** notifications are a placeholder; issuer redemption is not automated; Blend is discovery-only in the inspected backend, not a supported borrowing route. View-only mode uses a public account and blocks money-moving actions. Asset routes may be disabled or unverified, and liquidity, provider access and network support vary.

## Architecture

- **Frontend:** Next.js App Router, React, TypeScript, TanStack Query, React Hook Form, Zod and shadcn-style components. The app calls the backend through `src/services/api`.
- **Authentication and wallet signing:** Privy supplies Google authentication and Stellar wallet signing. The frontend sends the access token to the backend for wallet provisioning, signs backend-built Stellar XDR or SEP-53 messages through Privy, and sends signatures for submission. This is an implemented flow, not a verified recovery claim.
- **Backend:** a separate Fastify/TypeScript service with PostgreSQL and Drizzle provides the asset registry, wallet and portfolio endpoints, quotes, transaction construction/submission, liquidity comparisons and resumable lending flows. It integrates Stellar Horizon/Soroban RPC and the Stellar SDK; it also integrates third-party **Soroswap** for swap quotes/builds, **Templar** for lending and bridge/relayer operations, and **Blend** for market discovery. These are external services/protocols, not userelic-built infrastructure.
- **Stellar:** assets, balances, trustlines and signed transactions are read or submitted on the configured Stellar network. Templar lending in the inspected backend targets Stellar **mainnet** and NEAR mainnet; testnet lending is unsupported there.

The inspected frontend is `main` at `3b4ae2c`. The separate local backend checkout is `backend` at `b515075`. **These snapshots are not confirmed compatible:** the frontend calls `/v1/me/wallet/setup` and expects fields including `borrowingOpen`, bridge information and `idleFunds`; the inspected backend exposes `/v1/me/wallet/usdc` and its market response returns `markets` without `borrowingOpen`. Confirm the backend version and API contract before running the complete journey.

### Frontend conventions

- **Money:** the API sends amounts as whole numbers in a token's smallest unit, as strings. Keep them as strings or `bigint`, and use `src/lib/money.ts` to read and show them. Never convert an amount to a JavaScript number, and never show an unknown amount as zero.
- **Loading data:** write a hook around `useQuery` with a key from `src/lib/query-keys.ts`, and render it through `QueryState`, which handles loading, errors and "Try again".
- **Errors:** show `errorMessage(error)`. Add a sentence for a new backend code in `src/lib/error-message.ts`.
- **Moving money:** the backend builds a transaction, `useSignStellar` signs it in the browser with the user's Privy wallet, and `submitAndConfirm` sends it and waits for the result. Call `useRefreshAccount` afterwards. Private keys never reach this code.
- **Charts:** `recharts`, in one component per chart. Keep exact values as `bigint` for text; only positions on the screen may be numbers. Break the line where data is missing, and provide an accessible text alternative.
- **Card payments:** the backend returns the provider's signed payment page. `checkoutUrl` refuses any other site. Nothing shows while the backend has no provider keys.
- **Wallets:** only the backend creates them. Do not call Privy's wallet creation from the browser.
- **Pages:** every section in `src/features/app-shell/navigation.ts` requires login. Add new sections to the list in `src/proxy.ts` too; a test fails if you forget.

## How to run

**Prerequisites:** Node.js 24 for the inspected backend's native TypeScript execution (the frontend requires Node.js 20.9+), npm, pnpm 10.30.1, PostgreSQL 17 or Docker Compose, a configured Privy application with Google sign-in and an allowed frontend origin, and access to the backend and any provider credentials needed for the flows being tested. Use a test network and non-production accounts where supported.

### Backend

Obtain the backend in a **separate checkout** of the repository's `backend` branch. The following commands apply to the inspected checkout's `backend/` directory; do not assume it matches the deployed backend:

```sh
cd /path/to/userelic-backend/backend
pnpm install
docker compose up -d
cp .env.example .env
# Configure .env locally; do not commit it.
pnpm dev
```

The server defaults to port 8080, runs migrations and syncs the registry on startup. Required backend variables are `NETWORK` and `DATABASE_URL`; `USDC_TESTNET_CONTRACT` is required for the configured testnet USDC asset. `PORT`, `SOROBAN_RPC_URL`, `HORIZON_URL`, `CORS_ORIGINS` and `TRUST_PROXY` configure serving and network access. `PRIVY_APP_ID` and `PRIVY_APP_SECRET` are needed for Privy-backed wallet endpoints. `SOROSWAP_API_KEY` / `SOROSWAP_BASE_URL` and `TEMPLAR_API_KEY` / `TEMPLAR_BASE_URL` configure the respective providers; `NEAR_RPC_URL` configures the NEAR RPC. Optional funding, setup-fee, Blend and demonstration settings include `FUNDER_SECRET_KEY`, `ACCOUNT_FUNDING_XLM`, `ACCOUNT_FUNDING_DAILY_LIMIT`, `SETUP_FEE_ADDRESS`, `SETUP_FEE_USDC`, `BLEND_POOLS`, `VIEW_ONLY_ADDRESS` and `DB_POOL_MAX`. See the backend checkout's `backend/.env.example` and `backend/README.md` for meanings and conditions. Secrets belong only in the backend environment.

### Frontend

```sh
npm ci
cp .env.example .env.local
# Configure .env.local locally; do not commit it.
npm run dev -- -p 3001
```

Set `NEXT_PUBLIC_PRIVY_APP_ID` to the same Privy application used by the backend and `NEXT_PUBLIC_API_BASE_URL` to its base URL. These variables are public to browsers: **never put secrets or private keys in them**. The backend URL must use HTTPS, except for localhost HTTP. Configure the actual local and production origins in Privy and the backend's CORS settings.

The frontend includes a view-only experience, but the inspected backend's view-only setup and the current frontend have not been verified together. See the backend README for that checkout's `VIEW_ONLY_ADDRESS` / `pnpm dev:view` configuration and its restrictions.

## Checks

Frontend commands: `npm test`, `npm run lint`, `npm run typecheck`, and `npm run build`. For the inspected backend: `pnpm test` and `pnpm typecheck`; it defines no build or lint script. Backend tests use PGlite and fake provider responses, not live transactions.

At review time, backend type-check and all 262 fixture-based backend tests passed with Node.js 24.24.0. Frontend type-check passed; lint passed with an existing PostCSS warning. **The frontend test suite has 82 passing tests and one failing navigation/proxy assertion**: Activity and the legacy Portfolio redirect remain protected routes but are no longer sidebar entries. The production build could not complete in the review environment because `next/font` could not fetch Geist from Google Fonts. See the review summary for backend test results and environment constraints.

## Verify on Stellar

**No independently verified transaction hash or deployed userelic contract is available in the inspected material.** The inspected backend's `evidence/routes.json` is empty; its tests and provider fixtures are not transaction evidence. The registry includes third-party asset contract identifiers, but their presence in source code alone does not prove a userelic action. No successful purchase, wallet recovery, loan, repayment or withdrawal is claimed here.

The backend README describes opt-in round-trip scripts that record route evidence after a buy/sell or lending cycle. Those scripts can move real funds and require a properly configured wallet and explicit signatures; they were **not run** during this review. Add a network, explorer link, action and explanation of what each transaction proves only after the team verifies the relevant hash. Clearly label third-party contracts and protocols.

## Cross-chain lending

The inspected backend models Templar lending as a resumable sequence: derive or create a Templar universal account, sign a Stellar transfer to the bridge with its memo, wait for credit, sign SEP-53 messages for prepared NEAR-side lending actions, and bridge borrowed USDC or withdrawn collateral back to Stellar. Repayment follows the corresponding bridge and lending steps. Transfers, provider fees, delays and liquidation risk matter. These are integrated third-party flows, **not a verified end-to-end loan**. The inspected backend documents new Stellar collateral deposits for CETES/USTRY as unverified and notes that deJAAA/deJTRSY deposits are unsupported by that bridge path; confirm current provider and backend behavior before relying on it.

## Limitations and submission notes

- Wallet creation depends on backend/Privy configuration. Account activation, funding policy, USDC trustlines and user signing must be confirmed against the deployed backend; the two inspected checkouts document different funding/setup flows. Do not interpret the frontend's 5 XLM setup prompt as a universal Stellar minimum. Wallet recovery has not been verified.
- Issuer restrictions, trustlines, supported asset types, market liquidity and current quotes affect eligibility. The inspected backend says Soroban-asset withdrawals and some bridge deposits are unsupported; redemption requires issuer-specific handling.
- Templar's key and compatible backend deployment remain to be confirmed. Market data or liquidity alone does not establish that borrowing is open or that a user has borrowing capacity.
- The available Git history shows frontend, backend integration and lending-related commits dated December 2026, but does not establish the hackathon start date or which work was pre-existing. **Team confirmation is needed** before attributing specific work to the hackathon.
