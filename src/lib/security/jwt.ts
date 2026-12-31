import { randomUUID } from "node:crypto";
import {
  createRemoteJWKSet,
  errors as joseErrors,
  jwtVerify,
  SignJWT,
  type JWTPayload,
} from "jose";
import { AppError } from "@/lib/errors";
import type { AuthSession } from "@/lib/types/domain";

const GMAIL_EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@(gmail|googlemail)\.com$/i;
const GOOGLE_JWKS_URL = new URL("https://www.googleapis.com/oauth2/v3/certs");
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const WORKER_ISSUER_WEB = "caffconvert-web";
const WORKER_ISSUER_WORKER = "caffconvert-worker";
const WORKER_AUDIENCE = "internal";

const textEncoder = new TextEncoder();
let cachedGoogleJwks: ReturnType<typeof createRemoteJWKSet> | null = null;

function getGoogleJwks(): ReturnType<typeof createRemoteJWKSet> {
  if (!cachedGoogleJwks) {
    cachedGoogleJwks = createRemoteJWKSet(GOOGLE_JWKS_URL);
  }
  return cachedGoogleJwks;
}

function getSecretKey(envVarName: string): Uint8Array {
  const value = process.env[envVarName];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new AppError("CONFIG_MISSING", 500, `${envVarName} is not configured.`);
  }
  return textEncoder.encode(value.trim());
}

function isJoseError(error: unknown): error is joseErrors.JOSEError {
  return error instanceof joseErrors.JOSEError;
}

export function isGmailAddress(email: string): boolean {
  return GMAIL_EMAIL_REGEX.test(email.trim());
}

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: "user";
}

export interface RefreshTokenPayload {
  sub: string;
  email: string;
  jti: string;
}

export interface VerifiedRefreshToken extends RefreshTokenPayload {
  iat?: number;
  exp?: number;
}

export interface WorkerWebhookTokenPayload {
  iss: string;
  aud: string;
  jobId: string;
  jti: string;
  iat?: number;
  exp?: number;
}

export interface DownloadTokenPayload {
  jobId: string;
  storageKey: string;
  requesterHash: string;
}

export interface VerifiedDownloadToken extends DownloadTokenPayload {
  iat?: number;
  exp?: number;
}

export interface VerifiedGoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
  picture: string | null;
}

export async function signAccessToken(payload: AccessTokenPayload): Promise<string> {
  const secret = getSecretKey("JWT_ACCESS_SECRET");
  return new SignJWT({ email: payload.email, role: payload.role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(payload.sub)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(secret);
}

export async function verifyAccessToken(token: string): Promise<AuthSession> {
  const secret = getSecretKey("JWT_ACCESS_SECRET");
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ["HS256"] });
    if (
      typeof payload.sub !== "string" ||
      typeof payload.email !== "string" ||
      payload.role !== "user"
    ) {
      throw new AppError("UNAUTHORIZED", 401, "Invalid access token claims.");
    }
    return {
      sub: payload.sub,
      email: payload.email,
      role: "user",
      iat: payload.iat,
      exp: payload.exp,
    };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    if (isJoseError(error)) {
      throw new AppError("UNAUTHORIZED", 401, "Access token is invalid or expired.");
    }
    throw error;
  }
}

export async function signRefreshToken(payload: RefreshTokenPayload): Promise<string> {
  const secret = getSecretKey("JWT_REFRESH_SECRET");
  return new SignJWT({ email: payload.email })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(payload.sub)
    .setJti(payload.jti)
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(secret);
}

export async function verifyRefreshToken(token: string): Promise<VerifiedRefreshToken> {
  const secret = getSecretKey("JWT_REFRESH_SECRET");
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ["HS256"] });
    if (
      typeof payload.sub !== "string" ||
      typeof payload.email !== "string" ||
      typeof payload.jti !== "string"
    ) {
      throw new AppError("UNAUTHORIZED", 401, "Invalid refresh token claims.");
    }
    return {
      sub: payload.sub,
      email: payload.email,
      jti: payload.jti,
      iat: payload.iat,
      exp: payload.exp,
    };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    if (isJoseError(error)) {
      throw new AppError("UNAUTHORIZED", 401, "Refresh token is invalid or expired.");
    }
    throw error;
  }
}

export async function signWorkerServiceToken(jobId: string): Promise<string> {
  const secret = getSecretKey("WORKER_JWT_SECRET");
  return new SignJWT({ jobId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(WORKER_ISSUER_WEB)
    .setAudience(WORKER_AUDIENCE)
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime("60s")
    .sign(secret);
}

export async function verifyWorkerWebhookToken(token: string): Promise<WorkerWebhookTokenPayload> {
  const secret = getSecretKey("WORKER_JWT_SECRET");
  try {
    const { payload } = await jwtVerify(token, secret, {
      algorithms: ["HS256"],
      issuer: WORKER_ISSUER_WORKER,
      audience: WORKER_AUDIENCE,
    });
    if (
      typeof payload.jobId !== "string" ||
      typeof payload.jti !== "string" ||
      typeof payload.iss !== "string"
    ) {
      throw new AppError("UNAUTHORIZED", 401, "Invalid worker webhook token claims.");
    }
    return {
      iss: payload.iss,
      aud: WORKER_AUDIENCE,
      jobId: payload.jobId,
      jti: payload.jti,
      iat: payload.iat,
      exp: payload.exp,
    };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    if (isJoseError(error)) {
      throw new AppError("UNAUTHORIZED", 401, "Worker webhook token is invalid or expired.");
    }
    throw error;
  }
}

export async function signDownloadToken(payload: DownloadTokenPayload): Promise<string> {
  const secret = getSecretKey("DOWNLOAD_JWT_SECRET");
  return new SignJWT({
    jobId: payload.jobId,
    storageKey: payload.storageKey,
    requesterHash: payload.requesterHash,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(secret);
}

export async function verifyDownloadToken(token: string): Promise<VerifiedDownloadToken> {
  const secret = getSecretKey("DOWNLOAD_JWT_SECRET");
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ["HS256"] });
    if (
      typeof payload.jobId !== "string" ||
      typeof payload.storageKey !== "string" ||
      typeof payload.requesterHash !== "string"
    ) {
      throw new AppError("UNAUTHORIZED", 401, "Invalid download token claims.");
    }
    return {
      jobId: payload.jobId,
      storageKey: payload.storageKey,
      requesterHash: payload.requesterHash,
      iat: payload.iat,
      exp: payload.exp,
    };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    if (isJoseError(error)) {
      throw new AppError("UNAUTHORIZED", 401, "Download token is invalid or expired.");
    }
    throw error;
  }
}

export async function verifyGoogleIdToken(
  idToken: string,
  expectedAudience: string
): Promise<VerifiedGoogleIdentity> {
  try {
    const { payload } = await jwtVerify(idToken, getGoogleJwks(), {
      issuer: GOOGLE_ISSUERS,
      audience: expectedAudience,
    });
    return parseGoogleClaims(payload);
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    if (isJoseError(error)) {
      throw new AppError("UNAUTHORIZED", 401, "Google ID token verification failed.");
    }
    throw error;
  }
}

function parseGoogleClaims(payload: JWTPayload): VerifiedGoogleIdentity {
  if (typeof payload.sub !== "string" || typeof payload.email !== "string") {
    throw new AppError("UNAUTHORIZED", 401, "Google ID token is missing required claims.");
  }

  return {
    sub: payload.sub,
    email: payload.email.trim().toLowerCase(),
    emailVerified: payload.email_verified === true,
    name: typeof payload.name === "string" ? payload.name.trim() : null,
    picture: typeof payload.picture === "string" ? payload.picture : null,
  };
}
