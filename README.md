# userelic frontend

A modular Next.js App Router foundation for userelic, an investment and liquidity platform for tokenized real-world assets on Stellar.

## Getting started

Use Node.js 20.9 or newer.

1. `npm install`
2. Copy `.env.example` to `.env.local` and fill it in.
3. Start the backend (see its README), then run `npm run dev -- -p 3001`. The port matters: Google sign-in only works from the domains allowed in the Privy dashboard, currently `http://localhost:3001` and `https://userelic.app`.

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_PRIVY_APP_ID` | The app ID from the Privy dashboard, the same app the backend uses |
| `NEXT_PUBLIC_API_BASE_URL` | Where the backend runs, e.g. `http://localhost:8080` |

`NEXT_PUBLIC_` variables are visible to everyone who opens the site. Never put secrets or private keys in them, and never commit `.env.local`.

Before opening a pull request, run `npm run lint`, `npm run typecheck`, `npm test` and `npm run build`.

## Structure

| Folder | What belongs there |
|---|---|
| `src/app` | Routes only. A page reads its URL parameters and renders one screen from `src/features`. |
| `src/features/<feature>` | Everything one feature owns: `components` (UI), `hooks` (data and actions), `lib` (plain logic, unit tested). |
| `src/components/ui` | Shared building blocks in the shadcn/ui style: buttons, inputs, cards, sheets. |
| `src/components/shared` | Shared pieces that know about this product: page frame, messages, loading and error states, amounts. |
| `src/services/api` | One typed module per backend area. Nothing else calls the backend. |
| `src/lib` | Helpers used by several features: money, error messages, query keys, Stellar. |
| `src/providers`, `src/store` | App-wide providers and client-only state. |

## Conventions

- **Money:** the API sends amounts as whole numbers in a token's smallest unit, as strings. Keep them as strings or `bigint`, and use `src/lib/money.ts` to read and show them. Never convert an amount to a JavaScript number, and never show an unknown amount as zero.
- **Loading data:** write a hook around `useQuery` with a key from `src/lib/query-keys.ts`, and render it through `QueryState`, which handles loading, errors and "Try again".
- **Errors:** show `errorMessage(error)`. Add a sentence for a new backend code in `src/lib/error-message.ts`.
- **Moving money:** the backend builds a transaction, `useSignStellar` signs it in the browser with the user's Privy wallet, and `submitAndConfirm` sends it and waits for the result. Call `useRefreshAccount` afterwards. Private keys never reach this code.
- **Charts:** `recharts`, in one component per chart. Keep exact values as `bigint` for text; only positions on the screen may be numbers. Break the line where data is missing, and offer the same data as a table.
- **Card payments:** the backend returns the provider's signed payment page. `checkoutUrl` refuses any other site. Nothing shows while the backend has no provider keys.
- **Wallets:** only the backend creates them. Do not call Privy's wallet creation from the browser.
- **Pages:** every section in `src/features/app-shell/navigation.ts` requires login. Add new sections to the list in `src/proxy.ts` too; a test fails if you forget.

## Test network

The investments only exist on Stellar's main network. With the backend on the test network, Explore has nothing to buy, but sign-up, deposits, withdrawals and activity all work.

To see every screen with real figures, run the backend in view-only mode (see its README) and set `NEXT_PUBLIC_API_BASE_URL=http://localhost:8081`. Every page then shows a public mainnet account, and nothing can be bought, sold, deposited or withdrawn.
