import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { isAppError, toErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import {
  REFRESH_COOKIE_NAME,
  clearAuthCookies,
  hashToken,
  setAuthCookies,
} from "@/lib/security/cookies";
import { verifyRefreshToken } from "@/lib/security/jwt";
import {
  NO_STORE_HEADERS,
  issueSessionTokens,
  toAuthUser,
} from "@/app/api/_lib/auth-helpers";

function unauthorizedWithClear(message: string): NextResponse {
  const response = NextResponse.json(
    { error: { code: "UNAUTHORIZED", message } },
    { status: 401, headers: NO_STORE_HEADERS }
  );
  clearAuthCookies(response);
  return response;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const rawToken = request.cookies.get(REFRESH_COOKIE_NAME)?.value;
    if (!rawToken) {
      return unauthorizedWithClear("Refresh token is missing.");
    }

    let jwtPayload;
    try {
      jwtPayload = await verifyRefreshToken(rawToken);
    } catch (error) {
      if (isAppError(error) && error.code === "UNAUTHORIZED") {
        return unauthorizedWithClear("Refresh token is invalid or expired.");
      }
      throw error;
    }

    const tokenHash = hashToken(rawToken);
    const now = new Date();
    const db = getDb();

    // Return reuse status instead of throwing inside the transaction so mass revocation commits.
    const outcome = await db.$transaction(async (tx) => {
      const tokenRow = await tx.refreshToken.findUnique({
        where: { tokenHash },
      });

      if (!tokenRow || tokenRow.userId !== jwtPayload.sub) {
        return { kind: "invalid" as const };
      }

      if (tokenRow.revokedAt !== null) {
        await tx.refreshToken.updateMany({
          where: { userId: tokenRow.userId, revokedAt: null },
          data: { revokedAt: now },
        });
        return { kind: "reused" as const, userId: tokenRow.userId };
      }

      if (tokenRow.expiresAt.getTime() <= now.getTime()) {
        return { kind: "expired" as const };
      }

      const revoked = await tx.refreshToken.updateMany({
        where: { id: tokenRow.id, revokedAt: null },
        data: { revokedAt: now },
      });

      if (revoked.count === 0) {
        await tx.refreshToken.updateMany({
          where: { userId: tokenRow.userId, revokedAt: null },
          data: { revokedAt: now },
        });
        return { kind: "reused" as const, userId: tokenRow.userId };
      }

      const user = await tx.user.findUnique({
        where: { id: tokenRow.userId },
      });

      if (!user) {
        return { kind: "invalid" as const };
      }

      const tokens = await issueSessionTokens(tx, user);
      return { kind: "ok" as const, user, tokens };
    });

    if (outcome.kind === "reused") {
      logger.warn("Refresh token reuse detected; revoked all user sessions", {
        userId: outcome.userId,
      });
      return unauthorizedWithClear("Session invalidated due to token reuse.");
    }

    if (outcome.kind !== "ok") {
      return unauthorizedWithClear("Refresh token is invalid or expired.");
    }

    const response = NextResponse.json(
      { user: toAuthUser(outcome.user) },
      { status: 200, headers: NO_STORE_HEADERS }
    );
    setAuthCookies(response, outcome.tokens);
    return response;
  } catch (error) {
    return toErrorResponse(error);
  }
}
