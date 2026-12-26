# userelic frontend

A modular Next.js App Router foundation for userelic, an investment and liquidity platform for tokenized real-world assets on Stellar.

## Getting started

Use Node.js 20.9 or newer. Run `npm install`, copy `.env.example` to `.env.local`, then run `npm run dev`. Run `npm run build`, `npm run lint`, and `npm run typecheck` for validation.

Environment variables prefixed with `NEXT_PUBLIC_` are exposed to the browser. Never place secrets or private keys in them or commit `.env.local`.

## Structure

- `src/app`: routing, root layout, and global styles; keep routes thin.
- `src/components/ui`: shared shadcn/ui-style primitives for buttons, inputs, fields, and sheets; `components.json` supports the shadcn CLI. Use these for shared UI, including form controls and drawers. The mobile bottom drawer currently uses a Radix-backed sheet; the standard shadcn drawer uses Vaul, which requires installing its dependency.
- `src/features`: feature-owned UI and future business logic.
- `src/providers`: app-wide client providers, including TanStack Query and optional Privy.
- `src/services/api`: backend API client foundation; endpoint and authentication contracts remain to be agreed.
- `src/store`: Zustand client state.
- `src/lib` and `src/types`: shared utilities and types.

The stack includes Lucide, Motion, Recharts, and the Stellar SDK for future features. Privy initializes only when `NEXT_PUBLIC_PRIVY_APP_ID` is provided. Google sign-in uses Privy’s OAuth flow when the app ID is configured. Configure Google and authorized domains in the Privy dashboard; the sign-in flow requires an end-to-end test with a Google account. Stellar wallet provisioning, Stellar transaction signing, and Templar message signing are unverified and require coordination with the backend developer. Do not store private keys in the frontend.

## View-only overview

The overview requires a signed-in Privy user and a backend running in view-only mode. Set `NEXT_PUBLIC_API_BASE_URL` to the backend origin (the backend's documented local view-only port is `http://localhost:8081`) and restart Next.js after changing the environment. Configure the backend separately with the same Privy app ID, its server-only secret, and `VIEW_ONLY_ADDRESS`. See the backend branch's README for its setup.

The frontend calls `GET /v1/me`, confirms `wallet.status` is `view_only`, and then loads portfolio and activity for that shared public address. It never calls the wallet-creation endpoint. The chart remains empty until portfolio history is available. Unavailable or incomplete data is labeled rather than treated as zero.
