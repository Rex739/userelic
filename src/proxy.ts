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

  const response = NextResponse.redirect(new URL("/login", request.url));
  response.cookies.delete("userelic-session");
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export const config = { matcher: ["/overview/:path*"] };
