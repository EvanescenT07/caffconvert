import { randomUUID, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import type { User } from "@/generated/prisma/client";
import { Prisma, type DbClient, type DbTransaction } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { getSessionFromRequest, hashToken } from "@/lib/security/cookies";
import { signAccessToken, signRefreshToken } from "@/lib/security/jwt";
import type { AuthSession, AuthUser } from "@/lib/types/domain";

const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type DbOrTransaction = DbClient | DbTransaction;

export type SafeUserRow = Pick<
  User,
  | "id"
  | "email"
  | "name"
  | "avatarUrl"
  | "googleId"
  | "passwordHash"
  | "createdAt"
  | "lastLoginAt"
>;

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
}

export function safeStringEqual(left: string, right: string): boolean {
  const leftBuf = Buffer.from(left, "utf8");
  const rightBuf = Buffer.from(right, "utf8");
  if (leftBuf.length !== rightBuf.length) {
    return false;
  }
  return timingSafeEqual(leftBuf, rightBuf);
}

export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

export function assertValidUuid(value: string): string {
  if (!isValidUuid(value)) {
    throw new AppError("VALIDATION_ERROR", 400, "Invalid identifier format.");
  }
  return value;
}

export function toAuthUser(row: SafeUserRow): AuthUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    avatarUrl: row.avatarUrl,
    hasGoogle: row.googleId !== null,
    hasPassword: row.passwordHash !== null,
    createdAt: row.createdAt.toISOString(),
    lastLoginAt: row.lastLoginAt.toISOString(),
  };
}

export function sanitizeNextPath(
  rawNext: string | null | undefined,
  fallback = "/history"
): string {
  if (!rawNext) {
    return fallback;
  }
  const trimmed = rawNext.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    /[\u0000-\u001F\u007F]/.test(trimmed) ||
    trimmed === "/api" ||
    trimmed.startsWith("/api/")
  ) {
    return fallback;
  }
  return trimmed;
}

export function resolveAppBaseUrl(request: NextRequest): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.origin;
      }
    } catch (error) {
      if (!(error instanceof TypeError)) {
        throw error;
      }
    }
  }
  return request.nextUrl.origin;
}

export async function parseJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new AppError("VALIDATION_ERROR", 400, "Invalid JSON request body.");
    }
    throw error;
  }
}

export async function requireSession(request: NextRequest): Promise<AuthSession> {
  const session = await getSessionFromRequest(request);
  if (!session) {
    throw new AppError("UNAUTHORIZED", 401, "Authentication required.");
  }
  return session;
}

export async function issueSessionTokens(
  executor: DbOrTransaction,
  user: Pick<User, "id" | "email">
): Promise<IssuedTokens> {
  const jti = randomUUID();
  const [accessToken, refreshToken] = await Promise.all([
    signAccessToken({ sub: user.id, email: user.email, role: "user" }),
    signRefreshToken({ sub: user.id, email: user.email, jti }),
  ]);

  await executor.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
    },
  });

  return { accessToken, refreshToken };
}

export function isUniqueViolation(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    return true;
  }
  if (typeof error !== "object" || error === null) {
    return false;
  }
  if ("code" in error && (error.code === "P2002" || error.code === "23505")) {
    return true;
  }
  if ("cause" in error && typeof error.cause === "object" && error.cause !== null) {
    return (
      "code" in error.cause &&
      (error.cause.code === "P2002" || error.cause.code === "23505")
    );
  }
  return false;
}

export const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;
