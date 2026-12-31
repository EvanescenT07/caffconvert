import { createHash } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { isAppError } from "@/lib/errors";
import { verifyAccessToken } from "@/lib/security/jwt";
import type { AuthSession } from "@/lib/types/domain";

export const ACCESS_COOKIE_NAME = "cc_access_token";
export const REFRESH_COOKIE_NAME = "cc_refresh_token";
export const OAUTH_STATE_COOKIE_NAME = "cc_oauth_state";

const ACCESS_MAX_AGE_SEC = 60 * 15;
const REFRESH_MAX_AGE_SEC = 60 * 60 * 24 * 7;
const OAUTH_STATE_MAX_AGE_SEC = 60 * 10;

export interface OAuthStateCookiePayload {
  state: string;
  codeVerifier: string;
  next?: string;
}

function isSecureCookie(): boolean {
  return process.env.NODE_ENV === "production";
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function setAuthCookies(
  response: NextResponse,
  tokens: { accessToken: string; refreshToken: string }
): void {
  const secure = isSecureCookie();

  response.cookies.set(ACCESS_COOKIE_NAME, tokens.accessToken, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: ACCESS_MAX_AGE_SEC,
  });

  response.cookies.set(REFRESH_COOKIE_NAME, tokens.refreshToken, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/api/auth",
    maxAge: REFRESH_MAX_AGE_SEC,
  });
}

export function clearAuthCookies(response: NextResponse): void {
  const secure = isSecureCookie();

  response.cookies.set(ACCESS_COOKIE_NAME, "", {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });

  response.cookies.set(REFRESH_COOKIE_NAME, "", {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/api/auth",
    maxAge: 0,
  });
}

export function setOAuthStateCookie(
  response: NextResponse,
  payload: OAuthStateCookiePayload
): void {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  response.cookies.set(OAUTH_STATE_COOKIE_NAME, encoded, {
    httpOnly: true,
    secure: isSecureCookie(),
    sameSite: "lax",
    path: "/api/auth/google",
    maxAge: OAUTH_STATE_MAX_AGE_SEC,
  });
}

export function readOAuthStateCookie(request: NextRequest): OAuthStateCookiePayload | null {
  const raw = request.cookies.get(OAUTH_STATE_COOKIE_NAME)?.value;
  if (!raw) {
    return null;
  }

  try {
    const decoded = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as unknown;
    if (
      typeof decoded === "object" &&
      decoded !== null &&
      "state" in decoded &&
      "codeVerifier" in decoded &&
      typeof decoded.state === "string" &&
      typeof decoded.codeVerifier === "string"
    ) {
      const nextValue =
        "next" in decoded && typeof decoded.next === "string" ? decoded.next : undefined;
      return {
        state: decoded.state,
        codeVerifier: decoded.codeVerifier,
        next: nextValue,
      };
    }
    return null;
  } catch (error) {
    if (error instanceof SyntaxError) {
      return null;
    }
    throw error;
  }
}

export function clearOAuthStateCookie(response: NextResponse): void {
  response.cookies.set(OAUTH_STATE_COOKIE_NAME, "", {
    httpOnly: true,
    secure: isSecureCookie(),
    sameSite: "lax",
    path: "/api/auth/google",
    maxAge: 0,
  });
}

export async function getSessionFromRequest(request: NextRequest): Promise<AuthSession | null> {
  const token = request.cookies.get(ACCESS_COOKIE_NAME)?.value;
  if (!token) {
    return null;
  }

  try {
    return await verifyAccessToken(token);
  } catch (error) {
    if (isAppError(error) && error.code === "UNAUTHORIZED") {
      return null;
    }
    throw error;
  }
}
