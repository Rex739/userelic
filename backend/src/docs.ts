import swaggerUi from "@fastify/swagger-ui";
import type { SwaggerOptions } from "@fastify/swagger";
import type { FastifyInstance } from "fastify";

/** Where the interactive documentation is served. The document itself is at /v1/openapi.json. */
export const DOCS_PATH = "/docs";

const INTRO = `
Buy, sell, hold and borrow against tokenized real-world assets with USDC on Stellar.

### Amounts
Every amount is a **whole number in the asset's smallest unit, sent as a string**. With 7 decimals, \`"10000000"\` is 1 USDC.
\`null\` means *unknown*. Never show it as zero.

### Signing in
Routes with a padlock need the user's Privy access token: \`Authorization: Bearer <token>\`. Use **Authorize** to try them here.
Never paste a token into a page you do not trust.

Starting, signing or cancelling a lending action for a wallet created here also needs its owner's token.

### Moving money
The backend never holds a user's key. A request that moves money returns \`signing\` entries; the user's wallet signs them and
the matching \`submit\` or \`sign\` route takes the result.
* \`stellar_tx\`: sign \`xdr\` for \`networkPassphrase\` and send it back as \`signedXdr\`.
* \`sep53_message\`: sign \`message\` (SEP-53) and send the base64 \`signature\`.

### Errors
Every error is \`{ "error": { "code", "message", "details"? } }\`. Decide on \`code\`; \`message\` is for people and may change.

### Limits
Per IP address and minute: 60 POST requests and 300 others. Starting a lending action or refreshing a flow: 5 in total.

### View-only servers
When \`wallet.status\` is \`view_only\`, everyone sees one public account, and every request that could move money is 403 \`view_only\`.
`.trim();

const TAGS = {
  Wallet: "Sign-up, the user's wallet, USDC setup and withdrawals.",
  Assets: "What can be bought and sold.",
  Trading: "Buy or sell in three calls: quote, build, submit.",
  Portfolio: "Balances, values and activity of an address.",
  Liquidity: "Compare the ways to turn a holding into USDC.",
  Lending: "Borrow USDC against a holding, through XOXNO or Templar. Mainnet only.",
  Flows: "Lending actions take several steps. A flow tracks them and says what to sign next.",
  System: "Status of the service.",
} as const;

interface OperationDoc {
  tag: keyof typeof TAGS;
  summary: string;
  description?: string;
  /** Needs the user's Privy token. */
  auth?: true;
  /** An example request body. */
  example?: object;
}

const CETES = "stellar:CAL6ER2TI6CTRAY6BFXWNWA7WTYXUXTQCHUBCIBU5O6KM3HJFG6Z6VXV";
const ADDRESS = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const QUOTE_ID = "3f0c2a52-7d0f-4c59-9d53-0d2f6d0f6a11";
const MARKET = "ixlmcetes-ixlmusdc.v1.tmplr.near";

/** One entry per route, keyed by method and path. A test fails when a route has none. */
export const OPERATIONS: Record<string, OperationDoc> = {
  "GET /v1/health": { tag: "System", summary: "Service status", description: "The network in use, and whether each provider is configured and reachable. Provider checks are cached for 30 seconds." },

  "POST /v1/me/wallet": {
    tag: "Wallet", auth: true, summary: "Sign up, or get the wallet",
    description: "Call after every login. The first call creates the user's one Stellar wallet; later calls return the same one.\n\n`wallet.status`: `activating` (being opened on the network, poll `GET /v1/me`), `active`, `unfunded` (waiting for the user to send XLM to `wallet.address`, because the platform does not open accounts or cannot pay for it right now; it turns `active` by itself once the money arrives) or `view_only`.",
  },
  "GET /v1/me": { tag: "Wallet", auth: true, summary: "The signed-in user", description: "404 `user_not_found` before the first `POST /v1/me/wallet`." },
  "GET /v1/me/portfolio/history": {
    tag: "Portfolio", auth: true, summary: "How the portfolio's value changed",
    description: "Oldest first. `value` is US dollars with 7 decimals: assets plus collateral minus loans, without XLM; it can be negative. Values are recorded about every 6 hours from the day the wallet is opened, and only when every part of the value is known, so there can be gaps. `year` and `all` have one point a day. Deposits and withdrawals change the value too: this is not a return.",
  },
  "GET /v1/purchases": { tag: "Wallet", summary: "What can be bought by card or bank", description: "`provider` is `null` when this server does not offer it. `min` is the smallest amount of the asset; the provider may also have a minimum payment." },
  "POST /v1/me/purchase": {
    tag: "Wallet", auth: true, summary: "Start a card or bank payment", example: { code: "USDC" },
    description: "Returns the provider's payment page for this user's wallet. Call it from the user's own device right before opening the page: it only opens from the same IP address. USDC needs a wallet that accepts it (`usdc_not_ready` otherwise); XLM can also open a new wallet.",
  },
  "POST /v1/me/wallet/usdc": { tag: "Wallet", auth: true, summary: "Prepare the wallet to receive USDC", description: "A Stellar wallet must accept USDC once before it can receive any. Returns `ready: true` when nothing is needed, otherwise a transaction to sign. Call this before showing a deposit address." },
  "POST /v1/me/wallet/usdc/submit": { tag: "Wallet", auth: true, summary: "Submit the signed USDC setup", example: { signedXdr: "AAAAAg…" } },
  "POST /v1/me/wallet/setup": {
    tag: "Wallet", auth: true, summary: "Turn a deposit of XLM into a ready wallet",
    description: "Returns one transaction that turns on USDC, if needed, and converts the XLM the wallet does not need. 409 `wallet_not_active` before the first deposit.\n\nAmounts have 7 decimals. `missing` is XLM still to deposit (a first deposit is at least 5 XLM). `keep` stays in the wallet for network costs. `convert` is spare XLM, `receive` the USDC expected for it and `minReceive` the least accepted; both are `null` when there is no fair price right now. An empty `signing` means there is nothing to sign. The transaction is valid for 5 minutes: sign the one whose amounts you showed.",
  },
  "POST /v1/me/wallet/setup/submit": { tag: "Wallet", auth: true, summary: "Submit the signed wallet setup", example: { signedXdr: "AAAAAg…" } },
  "POST /v1/me/wallet/withdraw": {
    tag: "Wallet", auth: true, summary: "Build a withdrawal",
    description: "Returns a transaction to sign. Refused first when the money could not arrive: `destination_not_found`, `destination_cannot_receive`, `memo_required`. deJAAA and deJTRSY are `withdraw_unsupported`: sell them first.",
    example: { assetId: "stellar:CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75", amount: "10000000", destination: ADDRESS, memo: { type: "text", value: "12345" } },
  },
  "POST /v1/me/wallet/withdraw/submit": { tag: "Wallet", auth: true, summary: "Submit the signed withdrawal", example: { signedXdr: "AAAAAg…" } },

  "GET /v1/assets": { tag: "Assets", summary: "List assets", description: "Each asset has a state per route: `live` (proven with a real transaction), `unverified` (built, not proven yet) or `disabled`." },

  "POST /v1/swap/quote": {
    tag: "Trading", summary: "1. Get a price",
    description: "`amount` is what the user pays: USDC for `buy`, the asset for `sell`. Changes nothing. A quote expires quickly (`expiresAt`). `minOut` is the least the user can receive. Do not offer a trade whose `risk.level` is `high`.",
    example: { assetId: CETES, side: "buy", amount: "10000000" },
  },
  "POST /v1/swap/build": {
    tag: "Trading", summary: "2. Build the transaction",
    description: "Returns what to sign. When the wallet first has to accept the asset or pay the setup fee, only that is returned (`steps` has no `swap`): submit it, then quote and build again.",
    example: { quoteId: QUOTE_ID, address: ADDRESS },
  },
  "POST /v1/swap/submit": {
    tag: "Trading", summary: "3. Submit the signed transaction",
    description: "Waits for the network. Status `submitted` means the result is not known yet: send the same request again, which can never trade twice.",
    example: { quoteId: QUOTE_ID, address: ADDRESS, signedXdr: "AAAAAg…" },
  },

  "GET /v1/portfolio/{address}": { tag: "Portfolio", summary: "Balances, loans and value", description: "Parts that could not be read are `null` and named, never zero. Values use net asset values or oracle prices, not exchange quotes." },
  "GET /v1/transactions/{address}": { tag: "Portfolio", summary: "Activity, newest first", description: "Pass `nextCursor` as `cursor` for the next page." },

  "POST /v1/liquidity/compare": {
    tag: "Liquidity", summary: "Compare ways to get USDC",
    description: "Ranks selling, redeeming and borrowing for a holding. Routes that cannot be used now are listed with `available: false` and a reason.",
    example: { assetId: CETES, amount: "100000000" },
  },

  "GET /v1/lending/markets": { tag: "Lending", summary: "List loan markets", description: "Interest, available USDC and the ratios at which collateral is sold.\n\n`marketId` names one market: a pair of collateral and borrowed asset. Pass it unchanged to the other lending routes. For Templar it is the address of the market's contract on NEAR, not a web link: `ixlmcetes-ixlmusdc.v1.tmplr.near` lends USDC against CETES. Templar decides these ids, so always read them from here. An id that starts with `xoxno:` is a market of XOXNO Lending, on Stellar itself.\n\n`collateralBridge` says how the collateral is sent in from Stellar (`via`: `stellar` when the wallet pays the lender directly, `hot` or `templar` for a bridge, with fees and minimums), and is null when it cannot be. `borrowingOpen` on a market says whether this server can start loans there; the one beside `markets` is true when any market is open.\n\nXOXNO markets also have `maxDepositValue` (the most one wallet may put in through us, over all XOXNO markets), `minCollateralValue` (what a loan needs at least), both in USD with 7 decimals, and `depositRoom`. XOXNO is new and small, and one key controls it: tell users so before they deposit." },
  "POST /v1/lending/account": { tag: "Lending", summary: "Open a lending account", description: "Templar only; XOXNO needs none. Returns the account, or a flow with one message to sign when it does not exist yet. The other lending routes also do this when needed.", example: { address: ADDRESS } },
  "POST /v1/lending/deposit": { tag: "Lending", summary: "Add collateral", description: "Starts a flow. `amount` is in the collateral asset. XOXNO refuses more than `maxDepositValue` (`deposit_limit`).\n\nWith `via: hot` the transaction to sign is valid for about a minute. When it has run out (`expired: true`), call `POST /v1/flows/{id}/refresh` for a new one.", example: { address: ADDRESS, marketId: MARKET, amount: "100000000" } },
  "POST /v1/lending/borrow": {
    tag: "Lending", summary: "Borrow USDC",
    description: "Starts a flow. `collateralAmount` adds collateral in the same action. A loan may be at most 50% of the collateral's value (`ltv_above_policy`).",
    example: { address: ADDRESS, marketId: MARKET, collateralAmount: "1000000000", borrowAmount: "10000000" },
  },
  "POST /v1/lending/repay": { tag: "Lending", summary: "Repay a loan", description: "Starts a flow. `amount` is in USDC. At XOXNO, an amount of at least the debt clears it: the wallet pays up to 0.1% more for interest until it lands, and gets the rest back.", example: { address: ADDRESS, marketId: MARKET, amount: "10000000" } },
  "POST /v1/lending/withdraw": { tag: "Lending", summary: "Take back collateral", description: "Starts a flow. `amount` is in the collateral asset. At XOXNO, the full amount closes the position.", example: { address: ADDRESS, marketId: MARKET, amount: "100000000" } },

  "POST /v1/lending/return": { tag: "Lending", summary: "Send leftover money back to Stellar", description: "Starts a flow that returns all of one asset listed in the portfolio's `idleFunds`: what a failed or cancelled action left in the lending account.", example: { address: ADDRESS, assetId: CETES } },

  "GET /v1/flows/{id}": { tag: "Flows", summary: "Progress of an action", description: "Poll while `status` is `active` and the current step has nothing to sign. A request to sign that has run out is marked `expired: true`." },
  "POST /v1/flows/{id}/sign": { tag: "Flows", summary: "Send a signature", description: "Send exactly one: `signedXdr` for a `stellar_tx`, `signature` for a `sep53_message`.", example: { signature: "base64…" } },
  "POST /v1/flows/{id}/refresh": { tag: "Flows", summary: "Renew an expired request to sign" },
  "POST /v1/flows/{id}/cancel": { tag: "Flows", summary: "Cancel an action", description: "Only while it waits for a signature; otherwise 409 `cannot_cancel`." },
};

/** Options for @fastify/swagger: the introduction, and each route's entry merged into its schema for the document only. */
export const swaggerOptions: SwaggerOptions = {
  openapi: {
    info: { title: "userelic API", version: "0.1.0", description: INTRO },
    servers: [{ url: "/", description: "This server" }],
    tags: Object.entries(TAGS).map(([name, description]) => ({ name, description })),
    components: { securitySchemes: { privy: { type: "http", scheme: "bearer", bearerFormat: "JWT", description: "The user's Privy access token" } } },
  },
  transform: ({ schema, url, route }) => {
    const doc = OPERATIONS[`${String(route.method)} ${url.replace(/:(\w+)/g, "{$1}")}`];
    if (!doc) return { schema, url };
    const { tag, summary, description, auth, example } = doc;
    return {
      url,
      schema: {
        ...schema, tags: [tag], summary, ...(description ? { description } : {}), ...(auth ? { security: [{ privy: [] }] } : {}),
        ...(example && schema?.body ? { body: { ...(schema.body as object), example } } : {}),
      },
    };
  },
};

/** The interactive page. Its files are bundled, so it loads nothing from other sites. */
export function registerDocs(app: FastifyInstance): void {
  app.register(swaggerUi, {
    routePrefix: DOCS_PATH,
    staticCSP: true,
    theme: { title: "userelic API", css: [{ filename: "userelic.css", content: ".swagger-ui .topbar { display: none }" }] },
    uiConfig: { docExpansion: "list", displayRequestDuration: true, tryItOutEnabled: false, persistAuthorization: false },
  });
}
