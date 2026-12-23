import { createRemoteJWKSet, customFetch, errors, jwtVerify } from "jose";
import type { JWTVerifyGetKey } from "jose";
import { AppError, providerUnavailable } from "../errors.ts";
import { fetchJson, isStellarAccount } from "../http.ts";
import type { FetchLike } from "../http.ts";

const API = "https://api.privy.io/v1/wallets";
const DID_PREFIX = "did:privy:";

export interface PrivyWallet { id: string; address: string }

const unauthorized = (cause?: unknown) =>
  new AppError(401, "unauthorized", "a valid Privy access token is required", undefined, cause);

/**
 * Privy login tokens and wallet creation. Wallets are owned by the user (`owner.user_id`) with no extra signer, so
 * this backend can create them but cannot sign with them.
 */
export class PrivyClient {
  private readonly appId: string;
  private readonly headers: Record<string, string>;
  private readonly fetchFn: FetchLike;
  private readonly jwks: JWTVerifyGetKey;

  constructor(appId: string, appSecret: string, fetchFn: FetchLike) {
    this.appId = appId;
    this.fetchFn = fetchFn;
    this.headers = {
      authorization: `Basic ${Buffer.from(`${appId}:${appSecret}`).toString("base64")}`,
      "privy-app-id": appId,
      "content-type": "application/json",
    };
    this.jwks = createRemoteJWKSet(new URL(`https://auth.privy.io/api/v1/apps/${encodeURIComponent(appId)}/jwks.json`), {
      // A failed key download is an outage (502), and must not be reported as a bad token (401).
      [customFetch]: async (url, init) => {
        const res = await fetchFn(url, init as RequestInit).catch((e) => { throw providerUnavailable("privy", e); });
        if (res.status !== 200) throw providerUnavailable("privy");
        return res;
      },
    });
  }

  /** Verifies an `Authorization: Bearer <access token>` header and returns the user's Privy id (did:privy:...). */
  async authenticate(header: string | undefined, now: Date): Promise<string> {
    const token = /^Bearer ([^\s]+)$/i.exec(header ?? "")?.[1];
    if (!token) throw unauthorized();
    try {
      const { payload } = await jwtVerify(token, this.jwks, {
        algorithms: ["ES256"], issuer: "privy.io", audience: this.appId, requiredClaims: ["sub", "exp"], currentDate: now,
      });
      if (!/^did:privy:[a-zA-Z0-9_-]{1,100}$/.test(payload.sub!)) throw unauthorized();
      return payload.sub!;
    } catch (e) {
      if (e instanceof AppError) throw e;
      if (e instanceof errors.JWKSTimeout || e instanceof errors.JWKSInvalid) throw providerUnavailable("privy", e);
      throw unauthorized(e);
    }
  }

  /**
   * The user's one Stellar wallet, created on first call. Privy keeps `external_id` unique per app, so a repeat (a
   * concurrent sign-up, or a retry after a lost response) is refused and the existing wallet is read back. No
   * idempotency key: Privy would replay a 5xx for 24 hours, blocking the user from signing up.
   */
  async ensureWallet(privyUserId: string): Promise<PrivyWallet> {
    const externalId = `userelic-${privyUserId.slice(DID_PREFIX.length)}`;
    try {
      return this.parse(await fetchJson(this.fetchFn, "privy", API, {
        method: "POST", headers: this.headers,
        body: JSON.stringify({ chain_type: "stellar", owner: { user_id: privyUserId }, external_id: externalId }),
      }), externalId);
    } catch (e) {
      if (!(e instanceof AppError) || e.code !== "provider_rejected") throw e;
      try {
        return this.parse(await fetchJson(this.fetchFn, "privy", `${API}/ext_wal_${externalId}`,
          { headers: this.headers }, { retries: 1 }), externalId);
      } catch (readError) {
        // No existing wallet: the create itself was refused, which is a fault in our request or setup.
        if (readError instanceof AppError && readError.code === "provider_rejected")
          throw new AppError(502, "wallet_creation_failed", "privy refused to create the wallet", undefined, e);
        throw readError;
      }
    }
  }

  private parse(raw: unknown, externalId: string): PrivyWallet {
    const w = raw as { id?: unknown; address?: unknown; chain_type?: unknown; external_id?: unknown } | null;
    if (typeof w?.id !== "string" || typeof w.address !== "string" || !isStellarAccount(w.address) ||
        w.chain_type !== "stellar" || w.external_id !== externalId)
      throw new AppError(502, "provider_unavailable", "privy returned an unexpected wallet", { provider: "privy" });
    return { id: w.id, address: w.address };
  }
}
