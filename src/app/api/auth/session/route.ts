import { NextRequest, NextResponse } from "next/server";
import { verifyPrivyToken } from "@/lib/auth/verify-privy-token";

export async function POST(request: NextRequest) {
  // The browser sends Origin on same-origin fetch requests. Do not accept cross-site session changes.
  if (request.headers.get("origin") !== request.nextUrl.origin) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }

  try {
    const { token } = await request.json();
    if (typeof token !== "string") throw new Error("Missing token");
    const session = await verifyPrivyToken(token);
    const response = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    response.cookies.set("userelic-session", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: Math.max(0, session.expiresAt - Math.floor(Date.now() / 1000)),
    });
    return response;
  } catch {
    return NextResponse.json({ error: "Could not verify your session" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
}
