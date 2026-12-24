import type { FastifyInstance } from "fastify";
import { AppError } from "./errors.ts";

/** The only POST routes that change nothing on the network. Everything not listed is refused, so new routes are safe. */
const READS = new Set(["/v1/me/wallet", "/v1/swap/quote", "/v1/liquidity/compare"]);

/** View-only mode: refuses every request that could move money, whatever the client shows. */
export function registerViewOnly(app: FastifyInstance): void {
  app.addHook("onRequest", async (req) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method) || READS.has(req.routeOptions.url ?? "")) return;
    throw new AppError(403, "view_only", "this server is view only: it cannot move money");
  });
}

/** What `/v1/me` answers for every signed-in user in view-only mode. No wallet or user is created. */
export const viewOnlyUser = (address: string, now: Date) => ({
  userId: "view-only", wallet: { id: "view-only", address, status: "view_only" },
  setupFee: { amount: "0", decimals: 7, status: "none" }, createdAt: now.toISOString(),
});
