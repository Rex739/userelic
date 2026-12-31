# userelic

**Discover, invest in and access liquidity from tokenized real-world assets on Stellar.** userelic gives users one interface to explore RWA tokens, manage their holdings and use eligible assets as collateral for borrowing. Third-party providers issue the assets and operate the trading and lending protocols.

[Live application](https://userelic.app)

## User journey and current status

The team recorded this end-to-end journey for the demo.

1. Sign in with Google and access a Stellar wallet.
2. Fund the wallet and explore supported assets.
3. Review a quote and purchase an asset.
4. Use eligible holdings as collateral and borrow USDC through an available lending market, including XOXNO.
5. Repay the loan and withdraw collateral.
6. View holdings, balances and activity in the app.

The [Stellar transactions](#verify-on-stellar) document the purchase and XOXNO loan lifecycle. Availability, eligibility, liquidity, rates and asset support depend on the market and network.

## Verify on Stellar

The team reports initiating these five successful **Stellar mainnet** transactions through userelic. The purchase settled on December 29, 2026 at 21:06:39 UTC. The XOXNO calls followed on December 30, 2026. The borrow, repay and withdrawal calls identify position **167**.

| Action | Provider | Stellar Expert | Outcome |
| --- | --- | --- | --- |
| Purchase | Soroswap | [View transaction](https://stellar.expert/explorer/public/tx/0e9171e54a8d3e316e82846b0215388855e923a4aeb97ee1b9628cc13b9e882f) | Swapped 13.868776 USDC for 12.7766614 USTRY. |
| Deposit collateral | XOXNO | [View transaction](https://stellar.expert/explorer/public/tx/036a79a3ffbfb7805a34996d55c68a95adaba6d5c665210a0892d1583e39f157) | Supplied 10 USTRY. |
| Borrow | XOXNO | [View transaction](https://stellar.expert/explorer/public/tx/1285f82ba00bdfb9a7eb8eb6f411410a1667c3b69bd67f7732abc072014ce9ee) | Received 5.42 USDC. |
| Repay | XOXNO | [View transaction](https://stellar.expert/explorer/public/tx/7daa4d8f4cb70072601427aee40c1d36d4850936348321503dd1a3f6ddab96df) | Repaid 5.4254216 USDC. |
| Withdraw collateral | XOXNO | [View transaction](https://stellar.expert/explorer/public/tx/7249ee5bf2d6cd81986ab65fd3a291fb1a7b67bc4c37c9b11e292e84f31ef88c) | Received 10 USTRY back. |

The purchase also included a separate payment of 0.0138826 USDC. The repayment included an additional transfer of 0.0054209 USDC.

## Architecture

- Frontend: Next.js App Router, React, TypeScript, TanStack Query, React Hook Form, Zod and shadcn-style components. The app calls the backend through `src/services/api`.
- Authentication and wallet signing: Privy supplies Google authentication and is integrated with the Stellar wallet signing flow. The frontend sends the access token to the backend for wallet provisioning, signs backend-built Stellar XDR or SEP-53 messages through Privy, and sends signatures for submission. Wallet recovery across sessions remains unverified.
- Backend: a separate Fastify/TypeScript service with PostgreSQL and Drizzle provides the asset registry, wallet and portfolio endpoints, quotes, transaction construction/submission, liquidity comparisons and resumable lending flows. It integrates Stellar Horizon/Soroban RPC and the Stellar SDK; it also integrates third-party Soroswap for swap quotes/builds, XOXNO for lending, Templar for lending and bridge/relayer operations where configured, and Blend for market discovery. These providers operate their own protocols.
- Stellar: assets, balances, trustlines and signed transactions are read or submitted on the configured Stellar network. Templar lending in the local backend checkout targets Stellar mainnet and NEAR mainnet; testnet lending is unsupported there.

The local backend checkout may differ from the deployed service. Check its API contract for wallet setup and market availability before running the full journey.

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

**Prerequisites** Node.js 24 for the local backend's native TypeScript execution (the frontend requires Node.js 20.9+), npm, pnpm 10.30.1, PostgreSQL 17 or Docker Compose, a configured Privy application with Google sign-in and an allowed frontend origin, and access to the backend and any provider credentials needed for the flows being tested. Use a test network and non-production accounts where supported.

### Backend

Obtain the backend in a **separate checkout** of the repository's `backend` branch. Run the following commands in its `backend/` directory.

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

View-only mode blocks transactions. See the backend README for that checkout's `VIEW_ONLY_ADDRESS` / `pnpm dev:view` configuration and its restrictions.

## Checks

Run `npm test`, `npm run lint`, `npm run typecheck` and `npm run build` in the frontend. Run `pnpm test` and `pnpm typecheck` in the backend. Backend tests use PGlite and provider fixtures.

## Lending integrations

userelic integrates existing lending infrastructure, including XOXNO, to present available markets and support borrowing against eligible collateral. A user reviews the market, collateral, borrowing amount and terms, then signs the required actions to borrow, repay and withdraw collateral. Availability and capacity depend on the market, liquidity and user position. Interest, provider fees and liquidation risk apply. The precise transaction and signing sequence depends on the chosen provider and network.

## Current limitations

- Asset availability and eligibility depend on issuer requirements, supported markets and applicable restrictions.
- Quotes, borrowing capacity and transaction execution depend on current market liquidity and provider availability.
- Redemption options depend on the asset issuer and the integrations available for that asset.
- Notifications are a placeholder. Issuer redemption requires direct arrangements with the issuer.
- The local backend supports Blend for market discovery. View-only mode blocks money-moving actions.

## Hackathon development

userelic was built from scratch during Stellar Hacks: Full Orbit. It integrates existing Stellar-based assets and third-party trading and lending infrastructure. The project addresses the ’26 Mixtape areas **Real assets, at scale** and **More to plug into**.
