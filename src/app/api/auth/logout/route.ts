import { and, eq, isNull } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { refreshTokens } from "@/lib/db/schema";
import { logger } from "@/lib/logger";
import {
  REFRESH_COOKIE_NAME,
  clearAuthCookies,
  hashToken,
} from "@/lib/security/cookies";
import { NO_STORE_HEADERS } from "@/app/api/_lib/auth-helpers";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const rawToken = request.cookies.get(REFRESH_COOKIE_NAME)?.value;

  if (rawToken && isDatabaseConfigured()) {
    try {
      const db = getDb();
      await db
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(refreshTokens.tokenHash, hashToken(rawToken)),
            isNull(refreshTokens.revokedAt)
          )
        );
    } catch (error) {
      logger.warn("Failed revoking refresh token during logout", undefined, error);
    }
  }

  const response = NextResponse.json(
    { ok: true },
    { status: 200, headers: NO_STORE_HEADERS }
  );
  clearAuthCookies(response);
  return response;
}
