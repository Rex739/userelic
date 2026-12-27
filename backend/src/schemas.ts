import { Type } from "@sinclair/typebox";
import type { TProperties } from "@sinclair/typebox";

/**
 * Response schemas for the generated OpenAPI document. They document the shapes the routes already return and must
 * never strip a field: every object is open (additionalProperties: true), so Fastify's serializer passes unknown
 * fields (provider `details`, route state maps, ...) through; only the stable core of each shape is declared.
 */
const open = <T extends TProperties>(props: T) => Type.Object(props, { additionalProperties: true });
const nullable = <T extends ReturnType<typeof Type.String>>(t: T) => Type.Union([t, Type.Null()]);

export const ErrorBody = Type.Object({
  error: Type.Object({
    code: Type.String(), message: Type.String(),
    details: Type.Optional(Type.Object({}, { additionalProperties: true })),
  }),
});

/** 200 plus the shared error body for every 4xx/5xx. */
export const responses = <T extends ReturnType<typeof open>>(ok: T) => ({ 200: ok, "4xx": ErrorBody, "5xx": ErrorBody });

const ProviderHealth = open({
  configured: Type.Boolean(), reachable: Type.Union([Type.Boolean(), Type.Null()]),
  checkedAt: Type.Optional(Type.String()), error: Type.Optional(Type.String()),
});
export const HealthResponse = open({
  ok: Type.Boolean(), network: Type.String(), providers: Type.Record(Type.String(), ProviderHealth),
});

export const UserResponse = open({
  userId: Type.String(), wallet: open({ id: Type.String(), address: Type.String(), status: Type.String() }), createdAt: Type.String(),
  setupFee: open({ amount: Type.String(), decimals: Type.Integer(), status: Type.String() }),
});

export const AssetsResponse = open({
  assets: Type.Array(open({ id: Type.String(), code: Type.String(), decimals: Type.Integer(), minBuy: nullable(Type.String()), notes: Type.String() })),
});

const SigningRequests = Type.Array(open({ kind: Type.String(), xdr: Type.String(), networkPassphrase: Type.String(), description: Type.String() }));

export const QuoteResponse = open({
  quoteId: Type.String(), provider: Type.String(), network: Type.String(), assetId: Type.String(),
  side: Type.String(), amountIn: Type.String(), amountOut: Type.String(), minOut: Type.String(),
  decimalsIn: Type.Integer(), decimalsOut: Type.Integer(), priceImpactPct: Type.String(),
  fees: open({}), route: Type.Array(open({})), risk: open({ level: Type.String(), reasons: Type.Array(Type.String()) }),
  expiresAt: Type.String(), status: Type.String(),
});
export const BuildResponse = open({
  quoteId: Type.String(),
  signing: SigningRequests,
  steps: Type.Array(Type.String()), expiresAt: Type.String(),
  setupFee: Type.Optional(open({ amount: Type.String(), decimals: Type.Integer() })),
});
export const UsdcSetupResponse = open({
  ready: Type.Boolean(),
  signing: SigningRequests,
});
export const WalletSetupResponse = open({
  usdcReady: Type.Boolean(), xlmBalance: Type.String(), keep: Type.String(), missing: Type.String(), convert: Type.String(),
  receive: nullable(Type.String()), minReceive: nullable(Type.String()), signing: SigningRequests,
});
const TxRecord = open({ id: Type.String(), hash: Type.String(), status: Type.String() });
export const SubmitResponse = open({ transaction: TxRecord, balances: Type.Optional(Type.Array(open({}))) });

export const PortfolioResponse = open({
  address: Type.String(), network: Type.String(), holdings: Type.Array(open({})),
  lendingPositions: Type.Union([Type.Array(open({})), Type.Null()]),
  positionsStatus: Type.String(), positionsError: Type.Optional(open({ code: Type.String(), message: Type.String() })),
  openFlows: Type.Array(open({})), idleFunds: Type.Union([Type.Array(open({})), Type.Null()]), valuation: open({}),
  netWorth: open({
    walletUsd: Type.String(), collateralUsd: nullable(Type.String()), debtUsd: nullable(Type.String()),
    netUsd: nullable(Type.String()), complete: Type.Boolean(), valueDecimals: Type.Integer(),
  }),
});
export const TransactionsResponse = open({
  items: Type.Array(open({ id: Type.String(), kind: Type.String(), status: Type.String() })),
  nextCursor: nullable(Type.String()),
});

export const PurchaseOptionsResponse = open({
  provider: nullable(Type.String()), options: Type.Array(open({ code: Type.String(), min: Type.String(), decimals: Type.Integer() })),
});
export const PurchaseResponse = open({ url: Type.String() });
export const HistoryResponse = open({ points: Type.Array(open({ at: Type.String(), value: Type.String() })), valueDecimals: Type.Integer() });
export const CompareResponse = open({
  assetId: Type.String(), amount: Type.String(), navValueUsdc: nullable(Type.String()),
  routes: Type.Array(open({ kind: Type.String(), provider: Type.String(), available: Type.Boolean(), usdcOut: Type.String(), costUsdc: Type.String() })),
});

export const MarketsResponse = open({ markets: Type.Array(open({})), borrowingOpen: Type.Boolean() });
export const AccountResponse = open({ accountId: Type.String(), exists: Type.Boolean() });
export const FlowResponse = open({
  id: Type.String(), type: Type.String(), status: Type.String(), currentStep: Type.Integer(), steps: Type.Array(open({})),
});

export const WithdrawResponse = open({ signing: SigningRequests });
export const WalletSubmitResponse = open({ transaction: TxRecord });
