import { NextResponse, type NextRequest } from "next/server";
import { getDb, isDatabaseConfigured } from "@/lib/db";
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
      await db.refreshToken.updateMany({
        where: {
          tokenHash: hashToken(rawToken),
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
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
