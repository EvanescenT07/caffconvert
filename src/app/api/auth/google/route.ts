import { createHash, randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { setOAuthStateCookie } from "@/lib/security/cookies";
import {
  resolveAppBaseUrl,
  sanitizeNextPath,
} from "@/app/api/_lib/auth-helpers";

const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";

export function GET(request: NextRequest): NextResponse {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();

  if (!clientId || !clientSecret || !appUrl) {
    const baseUrl = resolveAppBaseUrl(request);
    return NextResponse.redirect(`${baseUrl}/login?auth_error=oauth_unconfigured`);
  }

  const baseUrl = resolveAppBaseUrl(request);
  const state = randomBytes(32).toString("base64url");
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");
  const next = sanitizeNextPath(request.nextUrl.searchParams.get("next"), "/history");

  const authorizeUrl = new URL(GOOGLE_AUTH_ENDPOINT);
  authorizeUrl.searchParams.set("client_id", clientId);
  authorizeUrl.searchParams.set("redirect_uri", `${baseUrl}/api/auth/google/callback`);
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("scope", "openid email profile");
  authorizeUrl.searchParams.set("state", state);
  authorizeUrl.searchParams.set("code_challenge", codeChallenge);
  authorizeUrl.searchParams.set("code_challenge_method", "S256");
  authorizeUrl.searchParams.set("prompt", "select_account");
  authorizeUrl.searchParams.set("access_type", "online");

  const response = NextResponse.redirect(authorizeUrl);
  setOAuthStateCookie(response, { state, codeVerifier, next });
  return response;
}
