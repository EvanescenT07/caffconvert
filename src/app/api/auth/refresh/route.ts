import { and, eq, isNull } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { refreshTokens, users } from "@/lib/db/schema";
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
    const outcome = await db.transaction(async (tx) => {
      const [tokenRow] = await tx
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.tokenHash, tokenHash))
        .limit(1);

      if (!tokenRow || tokenRow.userId !== jwtPayload.sub) {
        return { kind: "invalid" as const };
      }

      if (tokenRow.revokedAt !== null) {
        await tx
          .update(refreshTokens)
          .set({ revokedAt: now })
          .where(
            and(
              eq(refreshTokens.userId, tokenRow.userId),
              isNull(refreshTokens.revokedAt)
            )
          );
        return { kind: "reused" as const, userId: tokenRow.userId };
      }

      if (tokenRow.expiresAt.getTime() <= now.getTime()) {
        return { kind: "expired" as const };
      }

      const [revoked] = await tx
        .update(refreshTokens)
        .set({ revokedAt: now })
        .where(
          and(eq(refreshTokens.id, tokenRow.id), isNull(refreshTokens.revokedAt))
        )
        .returning({ id: refreshTokens.id });

      if (!revoked) {
        await tx
          .update(refreshTokens)
          .set({ revokedAt: now })
          .where(
            and(
              eq(refreshTokens.userId, tokenRow.userId),
              isNull(refreshTokens.revokedAt)
            )
          );
        return { kind: "reused" as const, userId: tokenRow.userId };
      }

      const [user] = await tx
        .select()
        .from(users)
        .where(eq(users.id, tokenRow.userId))
        .limit(1);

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
