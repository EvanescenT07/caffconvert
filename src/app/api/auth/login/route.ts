import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { AppError, toErrorResponse } from "@/lib/errors";
import { setAuthCookies } from "@/lib/security/cookies";
import { isGmailAddress } from "@/lib/security/jwt";
import { verifyPassword } from "@/lib/security/password";
import {
  NO_STORE_HEADERS,
  issueSessionTokens,
  parseJsonBody,
  toAuthUser,
} from "@/app/api/_lib/auth-helpers";

const loginSchema = z.object({
  email: z.string().trim().min(3).max(255),
  password: z.string().min(1).max(256),
});

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const rawBody = await parseJsonBody(request);
    const parsed = loginSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", 400, "Invalid login input.");
    }

    const email = parsed.data.email.trim().toLowerCase();
    if (!isGmailAddress(email)) {
      throw new AppError(
        "GMAIL_ONLY",
        400,
        "Only @gmail.com or @googlemail.com addresses are allowed."
      );
    }

    const db = getDb();
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!user) {
      throw new AppError("INVALID_CREDENTIALS", 401, "Invalid email or password.");
    }

    if (user.passwordHash === null) {
      throw new AppError(
        "GOOGLE_ACCOUNT_ONLY",
        409,
        "This account was registered with Google Sign-In."
      );
    }

    const isPasswordValid = await verifyPassword(
      parsed.data.password,
      user.passwordHash
    );
    if (!isPasswordValid) {
      throw new AppError("INVALID_CREDENTIALS", 401, "Invalid email or password.");
    }

    const sessionResult = await db.transaction(async (tx) => {
      const [updatedUser] = await tx
        .update(users)
        .set({ lastLoginAt: new Date() })
        .where(eq(users.id, user.id))
        .returning();

      const tokens = await issueSessionTokens(tx, updatedUser);
      return { user: updatedUser, tokens };
    });

    const response = NextResponse.json(
      { user: toAuthUser(sessionResult.user) },
      { status: 200, headers: NO_STORE_HEADERS }
    );
    setAuthCookies(response, sessionResult.tokens);
    return response;
  } catch (error) {
    return toErrorResponse(error);
  }
}
