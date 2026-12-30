import { NextRequest, NextResponse } from "next/server";
import { verifyPrivyToken } from "@/lib/auth/verify-privy-token";

export async function proxy(request: NextRequest) {
  const token = request.cookies.get("userelic-session")?.value;
  if (token) {
    try {
      await verifyPrivyToken(token);
      return NextResponse.next();
    } catch {
      // An expired, invalid, or unverifiable session must not grant access.
    }
  }

  const login = new URL("/login", request.url);
  const destination = request.nextUrl.clone();
  destination.searchParams.delete("_rsc");
  login.searchParams.set("next", `${destination.pathname}${destination.search}`);
  const response = NextResponse.redirect(login);
  response.cookies.delete("userelic-session");
  response.headers.set("Cache-Control", "no-store");
  return response;
}

// Next.js reads this at build time, so it must be literal. Keep it in step with features/app-shell/navigation.ts;
// proxy.test.ts fails when a section is missing.
export const config = {
  matcher: [
    "/overview/:path*",
    "/explore/:path*",
    "/portfolio/:path*",
    "/borrow/:path*",
    "/liquidity/:path*",
    "/activity/:path*",
    "/wallet/:path*",
    "/settings/:path*",
  ],
};
