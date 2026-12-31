import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { AppError, toErrorResponse } from "@/lib/errors";
import { setAuthCookies } from "@/lib/security/cookies";
import { isGmailAddress } from "@/lib/security/jwt";
import { hashPassword, validatePasswordStrength } from "@/lib/security/password";
import {
  NO_STORE_HEADERS,
  isUniqueViolation,
  issueSessionTokens,
  parseJsonBody,
  toAuthUser,
} from "@/app/api/_lib/auth-helpers";

const registerSchema = z.object({
  name: z.string().trim().max(100).optional(),
  email: z.string().trim().min(3).max(255),
  password: z.string().min(1).max(256),
});

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const rawBody = await parseJsonBody(request);
    const parsed = registerSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", 400, "Invalid registration input.");
    }

    const email = parsed.data.email.trim().toLowerCase();
    if (!isGmailAddress(email)) {
      throw new AppError(
        "GMAIL_ONLY",
        400,
        "Only @gmail.com or @googlemail.com addresses are allowed."
      );
    }

    const strength = validatePasswordStrength(parsed.data.password);
    if (!strength.valid) {
      throw new AppError(
        "VALIDATION_ERROR",
        400,
        strength.reason === "too_short"
          ? "Password must be at least 8 characters."
          : "Password must be at most 128 characters."
      );
    }

    const rawName = parsed.data.name ?? "";
    if (rawName.length > 0 && rawName.length < 2) {
      throw new AppError(
        "VALIDATION_ERROR",
        400,
        "Name must be at least 2 characters."
      );
    }
    const normalizedName = rawName.length > 0 ? rawName : null;

    const db = getDb();
    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existing) {
      throw new AppError(
        "CONFLICT",
        409,
        "An account with this Gmail address already exists."
      );
    }

    // Hash password outside the DB transaction to avoid holding a pooled connection during scrypt.
    const passwordHash = await hashPassword(parsed.data.password);

    let created;
    try {
      created = await db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(users)
          .values({
            email,
            passwordHash,
            name: normalizedName,
            googleId: null,
            avatarUrl: null,
            lastLoginAt: new Date(),
          })
          .returning();

        const tokens = await issueSessionTokens(tx, inserted);
        return { user: inserted, tokens };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError(
          "CONFLICT",
          409,
          "An account with this Gmail address already exists."
        );
      }
      throw error;
    }

    const response = NextResponse.json(
      { user: toAuthUser(created.user) },
      { status: 201, headers: NO_STORE_HEADERS }
    );
    setAuthCookies(response, created.tokens);
    return response;
  } catch (error) {
    return toErrorResponse(error);
  }
}
