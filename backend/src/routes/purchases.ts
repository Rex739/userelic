import { Type } from "@sinclair/typebox";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { Deps } from "../app.ts";
import { users } from "../db/schema.ts";
import { AppError, badRequest, notFound } from "../errors.ts";
import type { PurchaseCode } from "../providers/moonpay.ts";
import { registry } from "../registry/service.ts";
import { PurchaseOptionsResponse, PurchaseResponse, responses } from "../schemas.ts";

const Body = Type.Object({ code: Type.Union([Type.Literal("USDC"), Type.Literal("XLM")]) });

export function purchaseRoutes(app: FastifyInstance, deps: Deps) {
  app.get("/v1/purchases", { schema: { response: responses(PurchaseOptionsResponse) } }, async () => {
    const moonpay = deps.config.viewOnlyAddress ? undefined : deps.clients.moonpay;
    return { provider: moonpay ? "moonpay" : null, options: moonpay ? await moonpay.options() : [] };
  });

  app.post("/v1/me/purchase", { schema: { body: Body, response: responses(PurchaseResponse) } }, async (req) => {
    const { privy, moonpay, stellar } = deps.clients;
    if (!privy) throw new AppError(503, "provider_not_configured", "privy is not configured");
    const privyUserId = await privy.authenticate(req.headers.authorization, deps.now());
    if (!moonpay || !stellar) throw new AppError(503, "provider_not_configured", "card and bank payments are not configured");
    const [user] = await deps.db.select().from(users).where(eq(users.privyUserId, privyUserId));
    if (!user) throw notFound("user_not_found", "no wallet yet; call POST /v1/me/wallet");
    const { code } = req.body as { code: PurchaseCode };
    if (!(await moonpay.options()).some((o) => o.code === code)) throw badRequest("purchase_unavailable", `${code} is not for sale right now`);
    if (code === "USDC") {
      // The user would pay, and the delivery would then be rejected by the network.
      const usdc = await registry.usdc(deps.db, deps.config);
      const { balances } = await stellar.getAccount(user.address);
      if (!usdc || !balances.some((b) => b.assetId === usdc.id && b.authorized))
        throw badRequest("usdc_not_ready", "turn on USDC for this wallet before buying it");
    }
    // Back to the app afterwards, but only to an address the server is set up to serve.
    const { origin } = req.headers;
    const returnUrl = origin?.startsWith("https://") && deps.config.corsOrigins.includes(origin) ? `${origin}/wallet` : undefined;
    return { url: moonpay.checkoutUrl({ code, address: user.address, customerId: user.id, ip: req.ip, ...(returnUrl ? { returnUrl } : {}) }) };
  });
}
