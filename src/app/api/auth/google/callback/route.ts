import { eq, or } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { isAppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import {
  clearOAuthStateCookie,
  readOAuthStateCookie,
  setAuthCookies,
} from "@/lib/security/cookies";
import { isGmailAddress, verifyGoogleIdToken } from "@/lib/security/jwt";
import {
  issueSessionTokens,
  resolveAppBaseUrl,
  safeStringEqual,
  sanitizeNextPath,
} from "@/app/api/_lib/auth-helpers";

const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const TOKEN_EXCHANGE_TIMEOUT_MS = 15_000;

interface GoogleTokenResponse {
  id_token?: string;
}

function redirectWithError(baseUrl: string, errorCode: string): NextResponse {
  const response = NextResponse.redirect(
    `${baseUrl}/login?auth_error=${encodeURIComponent(errorCode)}`
  );
  clearOAuthStateCookie(response);
  return response;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const baseUrl = resolveAppBaseUrl(request);
  const oauthError = request.nextUrl.searchParams.get("error");
  if (oauthError) {
    logger.warn("Google OAuth callback returned error", { oauthError });
    return redirectWithError(baseUrl, "oauth_failed");
  }

  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  const oauthCookie = readOAuthStateCookie(request);

  if (!code || !state || !oauthCookie || !safeStringEqual(state, oauthCookie.state)) {
    return redirectWithError(baseUrl, "oauth_state_invalid");
  }

  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();

  if (!clientId || !clientSecret || !appUrl || !isDatabaseConfigured()) {
    logger.error("Google OAuth callback missing required configuration");
    return redirectWithError(baseUrl, "oauth_unconfigured");
  }

  try {
    const tokenParams = new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: `${baseUrl}/api/auth/google/callback`,
      grant_type: "authorization_code",
      code_verifier: oauthCookie.codeVerifier,
    });

    const tokenResponse = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: tokenParams,
      signal: AbortSignal.timeout(TOKEN_EXCHANGE_TIMEOUT_MS),
      cache: "no-store",
    });

    if (!tokenResponse.ok) {
      logger.warn("Google OAuth token exchange failed", {
        status: tokenResponse.status,
      });
      return redirectWithError(baseUrl, "oauth_failed");
    }

    const tokenData = (await tokenResponse.json()) as GoogleTokenResponse;
    if (typeof tokenData.id_token !== "string" || tokenData.id_token.length === 0) {
      logger.warn("Google OAuth response omitted id_token");
      return redirectWithError(baseUrl, "oauth_failed");
    }

    const identity = await verifyGoogleIdToken(tokenData.id_token, clientId);
    if (!identity.emailVerified) {
      return redirectWithError(baseUrl, "email_unverified");
    }

    const normalizedEmail = identity.email.trim().toLowerCase();
    if (!isGmailAddress(normalizedEmail)) {
      return redirectWithError(baseUrl, "gmail_only");
    }

    const db = getDb();
    const now = new Date();
    const result = await db.transaction(async (tx) => {
      const existingRows = await tx
        .select()
        .from(users)
        .where(or(eq(users.googleId, identity.sub), eq(users.email, normalizedEmail)))
        .limit(2);

      const matchedByGoogleId = existingRows.find(
        (row) => row.googleId === identity.sub
      );
      const matchedByEmail = existingRows.find(
        (row) => row.email === normalizedEmail
      );

      let activeUser;
      if (matchedByGoogleId) {
        const [updated] = await tx
          .update(users)
          .set({
            name: identity.name ?? matchedByGoogleId.name,
            avatarUrl: identity.picture ?? matchedByGoogleId.avatarUrl,
            lastLoginAt: now,
          })
          .where(eq(users.id, matchedByGoogleId.id))
          .returning();
        activeUser = updated;
      } else if (matchedByEmail) {
        if (
          matchedByEmail.googleId !== null &&
          matchedByEmail.googleId !== identity.sub
        ) {
          logger.warn("Google OAuth sub mismatch for existing email", {
            userId: matchedByEmail.id,
          });
          return { kind: "conflict" as const };
        }
        const [linked] = await tx
          .update(users)
          .set({
            googleId: identity.sub,
            name: identity.name ?? matchedByEmail.name,
            avatarUrl: identity.picture ?? matchedByEmail.avatarUrl,
            lastLoginAt: now,
          })
          .where(eq(users.id, matchedByEmail.id))
          .returning();
        activeUser = linked;
      } else {
        const [inserted] = await tx
          .insert(users)
          .values({
            googleId: identity.sub,
            email: normalizedEmail,
            passwordHash: null,
            name: identity.name,
            avatarUrl: identity.picture,
            lastLoginAt: now,
          })
          .returning();
        activeUser = inserted;
      }

      const tokens = await issueSessionTokens(tx, activeUser);
      return { kind: "ok" as const, tokens };
    });

    if (result.kind !== "ok") {
      return redirectWithError(baseUrl, "oauth_failed");
    }

    const safeNext = sanitizeNextPath(oauthCookie.next, "/history");
    const response = NextResponse.redirect(`${baseUrl}${safeNext}`);
    clearOAuthStateCookie(response);
    setAuthCookies(response, result.tokens);
    return response;
  } catch (error) {
    if (isAppError(error) && error.code === "UNAUTHORIZED") {
      logger.warn("Google ID token rejected", { code: error.code });
      return redirectWithError(baseUrl, "oauth_failed");
    }
    logger.error("Google OAuth callback failed", undefined, error);
    return redirectWithError(baseUrl, "oauth_failed");
  }
}
