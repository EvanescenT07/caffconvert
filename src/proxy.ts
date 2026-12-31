import { NextResponse, type NextRequest } from "next/server";
import { getSessionFromRequest } from "@/lib/security/cookies";

function buildLoginRedirect(request: NextRequest): NextResponse {
  const nextPath = `${request.nextUrl.pathname}${request.nextUrl.search}`;
  const loginUrl = new URL("/login", request.nextUrl.origin);
  loginUrl.searchParams.set("next", nextPath);
  // Signal /login to attempt silent refresh because the refresh cookie is scoped to /api/auth.
  loginUrl.searchParams.set("refresh", "1");
  return NextResponse.redirect(loginUrl);
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const session = await getSessionFromRequest(request);
  if (!session) {
    return buildLoginRedirect(request);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/history", "/history/:path*"],
};
