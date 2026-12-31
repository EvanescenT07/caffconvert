import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { toErrorResponse } from "@/lib/errors";
import { clearAuthCookies } from "@/lib/security/cookies";
import {
  NO_STORE_HEADERS,
  requireSession,
  toAuthUser,
} from "@/app/api/_lib/auth-helpers";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const session = await requireSession(request);
    const db = getDb();
    const user = await db.user.findUnique({
      where: { id: session.sub },
      select: {
        id: true,
        email: true,
        name: true,
        avatarUrl: true,
        googleId: true,
        passwordHash: true,
        createdAt: true,
        lastLoginAt: true,
      },
    });

    if (!user) {
      const response = NextResponse.json(
        { error: { code: "UNAUTHORIZED", message: "Account not found." } },
        { status: 401, headers: NO_STORE_HEADERS }
      );
      clearAuthCookies(response);
      return response;
    }

    return NextResponse.json(
      { user: toAuthUser(user) },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
