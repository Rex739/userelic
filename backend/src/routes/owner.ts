import { eq } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import type { Deps } from "../app.ts";
import { users } from "../db/schema.ts";
import { AppError } from "../errors.ts";

/**
 * Only the owner may act for a wallet created by our sign-up. Without this, anyone could start a loan action for
 * someone else's address and have the app offer it to them for signing. Outside wallets have no login to check.
 */
export async function assertOwner(deps: Deps, req: FastifyRequest, address: string): Promise<void> {
  const [user] = await deps.db.select({ privyUserId: users.privyUserId }).from(users).where(eq(users.address, address));
  if (!user) return;
  const { privy } = deps.clients;
  if (!privy) throw new AppError(503, "provider_not_configured", "privy is not configured");
  if ((await privy.authenticate(req.headers.authorization, deps.now())) !== user.privyUserId)
    throw new AppError(403, "not_your_wallet", "this wallet belongs to another user");
}
