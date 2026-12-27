import { Type } from "@sinclair/typebox";
import { Asset, Operation, Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Deps } from "../app.ts";
import { users } from "../db/schema.ts";
import { AppError, badRequest, conflict, notFound } from "../errors.ts";
import { setupFeeView } from "../funding/setup-fee.ts";
import { registry } from "../registry/service.ts";
import { portfolioHistory } from "../portfolio/history.ts";
import type { HistoryRange } from "../portfolio/history.ts";
import { HistoryResponse, UsdcSetupResponse, UserResponse, WalletSetupResponse, WalletSubmitResponse, WithdrawResponse, responses } from "../schemas.ts";
import { classicTx } from "../stellar/classic.ts";
import { PASSPHRASE } from "../stellar/client.ts";
import { viewOnlyUser } from "../view-only.ts";
import { buildWalletSetup, recognizeDeposit, submitWalletSetup } from "../wallet/setup.ts";
import { buildWithdrawal, submitWithdrawal } from "../wallet/withdraw.ts";
import type { WithdrawInput } from "../wallet/withdraw.ts";

const SubmitBody = Type.Object({ signedXdr: Type.String({ minLength: 1 }) });
// Amount, address and memo are validated by buildWithdrawal, which gives each its own error code.
const WithdrawBody = Type.Object({
  assetId: Type.String(), amount: Type.String(), destination: Type.String(),
  memo: Type.Optional(Type.Object({ type: Type.Union([Type.Literal("text"), Type.Literal("id")]), value: Type.String() })),
});

const HistoryQuery = Type.Object({
  range: Type.Union([Type.Literal("week"), Type.Literal("month"), Type.Literal("year"), Type.Literal("all")], { default: "month" }),
});

export function userRoutes(app: FastifyInstance, deps: Deps) {
  const { viewOnlyAddress } = deps.config;
  // active: open on the network; activating: the platform will open it shortly; unfunded: waiting for the user's own XLM,
  // because there is no funder key or the funder cannot pay right now. A payment already sent (fundingHash) is awaited.
  const status = (u: typeof users.$inferSelect) =>
    u.fundedAt ? "active" : u.fundingHash || (deps.config.funderSecretKey && !deps.funder?.stalled) ? "activating" : "unfunded";
  const view = async (stored: typeof users.$inferSelect) => {
    const u = await recognizeDeposit(deps.db, deps.clients.stellar, stored, deps.now());
    return {
      userId: u.id, wallet: { id: u.walletId, address: u.address, status: status(u) },
      setupFee: await setupFeeView(deps.db, deps.config, u), createdAt: u.createdAt.toISOString(),
    };
  };

  const session = async (req: FastifyRequest) => {
    const { privy } = deps.clients;
    if (!privy) throw new AppError(503, "provider_not_configured", "privy is not configured");
    return { privy, privyUserId: await privy.authenticate(req.headers.authorization, deps.now()) };
  };
  const find = async (privyUserId: string) =>
    (await deps.db.select().from(users).where(eq(users.privyUserId, privyUserId)))[0];

  app.get("/v1/me", { schema: { response: responses(UserResponse) } }, async (req) => {
    const { privyUserId } = await session(req);
    if (viewOnlyAddress) return viewOnlyUser(viewOnlyAddress, deps.now());
    const user = await find(privyUserId);
    if (!user) throw notFound("user_not_found", "no wallet yet; call POST /v1/me/wallet");
    return view(user);
  });

  // Only for the owner: unlike a balance, this cannot be looked up on the network.
  app.get("/v1/me/portfolio/history", { schema: { querystring: HistoryQuery, response: responses(HistoryResponse) } }, async (req) => {
    const { privyUserId } = await session(req);
    const user = viewOnlyAddress ? undefined : await find(privyUserId);
    if (!viewOnlyAddress && !user) throw notFound("user_not_found", "no wallet yet; call POST /v1/me/wallet");
    return portfolioHistory(deps.db, user?.address ?? viewOnlyAddress!, (req.query as { range: HistoryRange }).range, deps.now());
  });

  // Sign-up. Safe to call on every login: it creates the wallet once and returns the same one afterwards.
  app.post("/v1/me/wallet", { schema: { response: responses(UserResponse) } }, async (req) => {
    const { privy, privyUserId } = await session(req);
    if (viewOnlyAddress) return viewOnlyUser(viewOnlyAddress, deps.now());
    const existing = await find(privyUserId);
    if (existing) return view(existing);
    const wallet = await privy.ensureWallet(privyUserId);
    // A concurrent sign-up may have stored the same wallet first; either way the stored row is the answer.
    await deps.db.insert(users).values({ privyUserId, walletId: wallet.id, address: wallet.address })
      .onConflictDoNothing({ target: users.privyUserId });
    return view((await find(privyUserId))!);
  });

  /** The signed-in user together with what is needed to build and submit their Stellar transactions. */
  const walletOwner = async (req: FastifyRequest) => {
    const user = await find((await session(req)).privyUserId);
    if (!user) throw notFound("user_not_found", "no wallet yet; call POST /v1/me/wallet");
    const { stellar } = deps.clients;
    if (!stellar) throw new AppError(503, "provider_not_configured", "stellar client is not configured");
    return { user, stellar };
  };

  // USDC setup: a Stellar account cannot receive USDC until its owner has signed a trustline for it.
  const usdcSetup = async (req: FastifyRequest) => {
    const { user, stellar } = await walletOwner(req);
    const usdc = await registry.usdc(deps.db, deps.config);
    if (!usdc?.issuer) throw badRequest("usdc_unavailable", "no classic USDC asset in the registry for this network");
    return { user, stellar, usdc: { id: usdc.id, asset: new Asset(usdc.code, usdc.issuer) }, passphrase: PASSPHRASE[deps.config.network] };
  };

  app.post("/v1/me/wallet/usdc", { schema: { response: responses(UsdcSetupResponse) } }, async (req) => {
    const { user, stellar, usdc, passphrase } = await usdcSetup(req);
    const account = await stellar.getAccount(user.address);
    if (!account.exists) throw conflict("wallet_not_active", "the wallet is not open on the network yet; poll GET /v1/me");
    if (account.balances.some((b) => b.assetId === usdc.id)) return { ready: true, signing: [] };
    const tx = classicTx(user.address, account.sequence, passphrase, [Operation.changeTrust({ asset: usdc.asset })]);
    return { ready: false, signing: [{ kind: "stellar_tx", xdr: tx.toXDR(), networkPassphrase: passphrase, description: "Allow this wallet to hold USDC" }] };
  });

  app.post("/v1/me/wallet/usdc/submit", { schema: { body: SubmitBody, response: responses(WalletSubmitResponse) } }, async (req) => {
    const { user, stellar, usdc, passphrase } = await usdcSetup(req);
    const { signedXdr } = req.body as { signedXdr: string };
    let op;
    try {
      const tx = TransactionBuilder.fromXDR(signedXdr, passphrase);
      op = tx instanceof Transaction && tx.operations.length === 1 ? tx.operations[0] : undefined;
    } catch { throw badRequest("invalid_xdr", "could not parse transaction envelope"); }
    if (op?.type !== "changeTrust" || !(op.line instanceof Asset) || !op.line.equals(usdc.asset))
      throw badRequest("unexpected_transaction", "expected the signed USDC setup transaction");
    return { transaction: await stellar.submitSigned(deps.db, { xdr: signedXdr, address: user.address, kind: "change_trust" }) };
  });

  // First deposit in XLM: turns on USDC and converts what the wallet does not need, in one signature.
  app.post("/v1/me/wallet/setup", { schema: { response: responses(WalletSetupResponse) } }, async (req) => {
    const { user, stellar } = await walletOwner(req);
    return buildWalletSetup(deps.db, deps.config, stellar, user);
  });

  app.post("/v1/me/wallet/setup/submit", { schema: { body: SubmitBody, response: responses(WalletSubmitResponse) } }, async (req) => {
    const { user, stellar } = await walletOwner(req);
    return { transaction: await submitWalletSetup(deps.db, deps.config, stellar, user.address, (req.body as { signedXdr: string }).signedXdr) };
  });

  app.post("/v1/me/wallet/withdraw", { schema: { body: WithdrawBody, response: responses(WithdrawResponse) } }, async (req) => {
    const { user, stellar } = await walletOwner(req);
    return { signing: [await buildWithdrawal(deps.db, deps.config, stellar, user.address, req.body as WithdrawInput)] };
  });

  app.post("/v1/me/wallet/withdraw/submit", { schema: { body: SubmitBody, response: responses(WalletSubmitResponse) } }, async (req) => {
    const { user, stellar } = await walletOwner(req);
    return { transaction: await submitWithdrawal(deps.db, deps.config, stellar, user.address, (req.body as { signedXdr: string }).signedXdr) };
  });
}
