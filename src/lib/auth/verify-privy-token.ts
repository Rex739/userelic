import { createRemoteJWKSet, jwtVerify } from "jose";

const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
const jwks = appId
  ? createRemoteJWKSet(new URL(`https://auth.privy.io/api/v1/apps/${encodeURIComponent(appId)}/jwks.json`))
  : null;

/** Authenticate an access token for this Privy app. Never trust decoded claims alone. */
export async function verifyPrivyToken(token: string) {
  if (!appId || !jwks || !token || token.length > 16384) throw new Error("Authentication unavailable");
  const { payload } = await jwtVerify(token, jwks, {
    algorithms: ["ES256"],
    issuer: "privy.io",
    audience: appId,
    requiredClaims: ["sub", "exp", "iat"],
  });
  if (typeof payload.sub !== "string" || !payload.sub.startsWith("did:privy:") || typeof payload.exp !== "number") {
    throw new Error("Invalid session");
  }
  return { userId: payload.sub, expiresAt: payload.exp };
}
