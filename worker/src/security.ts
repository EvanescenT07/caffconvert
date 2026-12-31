import { lookup } from "node:dns/promises";
import { isIPv4, isIPv6 } from "node:net";
import { SignJWT, errors as joseErrors, jwtVerify } from "jose";
import type { Platform } from "./extractors/types";

export type WorkerErrorCode =
  | "UNAUTHORIZED"
  | "INVALID_URL"
  | "SSRF_BLOCKED"
  | "UNSUPPORTED_OR_PRIVATE"
  | "DURATION_EXCEEDED"
  | "FILE_TOO_LARGE"
  | "CANCELLED"
  | "CONFIG_MISSING"
  | "BAD_REQUEST"
  | "NOT_FOUND"
  | "METHOD_NOT_ALLOWED"
  | "CONFLICT"
  | "EXTRACTION_FAILED"
  | "UPLOAD_FAILED"
  | "WEBHOOK_FAILED"
  | "INTERNAL_ERROR";

export class WorkerError extends Error {
  readonly code: WorkerErrorCode;
  readonly statusCode: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: WorkerErrorCode,
    statusCode: number,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "WorkerError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export interface IncomingServiceJwtClaims {
  iss: "caffconvert-web";
  aud: "internal";
  jobId: string;
  jti: string;
  iat: number;
  exp: number;
}

const WEB_ISSUER = "caffconvert-web";
const WORKER_ISSUER = "caffconvert-worker";
const INTERNAL_AUDIENCE = "internal";

const PLATFORM_ALLOWED_HOSTS: Record<Platform, ReadonlySet<string>> = {
  youtube: new Set([
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
    "youtu.be",
  ]),
  tiktok: new Set([
    "tiktok.com",
    "www.tiktok.com",
    "m.tiktok.com",
    "vt.tiktok.com",
    "vm.tiktok.com",
  ]),
  instagram_story: new Set([
    "instagram.com",
    "www.instagram.com",
    "m.instagram.com",
  ]),
};

const ALL_ALLOWED_HOSTS = new Set<string>([
  ...PLATFORM_ALLOWED_HOSTS.youtube,
  ...PLATFORM_ALLOWED_HOSTS.tiktok,
  ...PLATFORM_ALLOWED_HOSTS.instagram_story,
]);

function getJwtSecretBytes(): Uint8Array {
  const secret = process.env.WORKER_JWT_SECRET?.trim();
  if (!secret) {
    throw new WorkerError(
      "CONFIG_MISSING",
      500,
      "WORKER_JWT_SECRET is not configured.",
    );
  }
  return new TextEncoder().encode(secret);
}

export async function verifyIncomingServiceJwt(
  authHeader: string | null,
): Promise<IncomingServiceJwtClaims> {
  if (!authHeader) {
    throw new WorkerError("UNAUTHORIZED", 401, "Missing Authorization header.");
  }

  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  if (!match) {
    throw new WorkerError(
      "UNAUTHORIZED",
      401,
      "Authorization header must use Bearer scheme.",
    );
  }

  const token = match[1];
  const secret = getJwtSecretBytes();

  try {
    const { payload } = await jwtVerify(token, secret, {
      algorithms: ["HS256"],
      issuer: WEB_ISSUER,
      audience: INTERNAL_AUDIENCE,
    });

    const jobId = payload.jobId;
    const jti = payload.jti;
    const iat = payload.iat;
    const exp = payload.exp;

    if (
      typeof jobId !== "string" ||
      jobId.length === 0 ||
      typeof jti !== "string" ||
      jti.length === 0 ||
      typeof iat !== "number" ||
      typeof exp !== "number"
    ) {
      throw new WorkerError(
        "UNAUTHORIZED",
        401,
        "Service token payload is missing required claims.",
      );
    }

    return {
      iss: WEB_ISSUER,
      aud: INTERNAL_AUDIENCE,
      jobId,
      jti,
      iat,
      exp,
    };
  } catch (error) {
    if (error instanceof WorkerError) {
      throw error;
    }
    if (error instanceof joseErrors.JOSEError) {
      throw new WorkerError(
        "UNAUTHORIZED",
        401,
        "Invalid or expired service token.",
        { reason: error.code },
      );
    }
    throw new WorkerError(
      "UNAUTHORIZED",
      401,
      "Service token verification failed.",
    );
  }
}

export async function signOutgoingWebhookJwt(jobId: string): Promise<string> {
  const secret = getJwtSecretBytes();
  return new SignJWT({ jobId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(WORKER_ISSUER)
    .setAudience(INTERNAL_AUDIENCE)
    .setJti(crypto.randomUUID())
    .setIssuedAt()
    .setExpirationTime("60s")
    .sign(secret);
}

function isBlockedIpv4(address: string): boolean {
  const parts = address.split(".").map((segment) => Number.parseInt(segment, 10));
  if (parts.length !== 4 || parts.some((octet) => Number.isNaN(octet) || octet < 0 || octet > 255)) {
    return true;
  }

  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) {
    return true;
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return true;
  }
  if (a === 169 && b === 254) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  // Block multicast and reserved ranges to prevent reaching non-unicast targets.
  if (a >= 224) {
    return true;
  }
  return false;
}

function expandIpv6Hextets(address: string): number[] | null {
  const zoneStripped = address.split("%")[0].toLowerCase();
  const halves = zoneStripped.split("::");
  if (halves.length > 2) {
    return null;
  }

  const parseSide = (side: string): number[] | null => {
    if (side === "") {
      return [];
    }
    const groups = side.split(":");
    const result: number[] = [];
    for (let i = 0; i < groups.length; i += 1) {
      const group = groups[i];
      if (group.includes(".")) {
        if (i !== groups.length - 1 || !isIPv4(group)) {
          return null;
        }
        const octets = group.split(".").map((part) => Number.parseInt(part, 10));
        result.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        const value = Number.parseInt(group, 16);
        if (Number.isNaN(value) || value < 0 || value > 0xffff) {
          return null;
        }
        result.push(value);
      }
    }
    return result;
  };

  const left = parseSide(halves[0]);
  if (!left) {
    return null;
  }
  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }

  const right = parseSide(halves[1]);
  if (!right) {
    return null;
  }
  const missing = 8 - left.length - right.length;
  if (missing < 0) {
    return null;
  }
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isBlockedIpv6(address: string): boolean {
  const normalized = address.split("%")[0].toLowerCase();
  if (normalized.startsWith("::ffff:")) {
    return true;
  }

  const hextets = expandIpv6Hextets(normalized);
  if (!hextets) {
    return true;
  }

  const isUnspecified = hextets.every((value) => value === 0);
  const isLoopback =
    hextets.slice(0, 7).every((value) => value === 0) && hextets[7] === 1;
  if (isUnspecified || isLoopback) {
    return true;
  }

  const isIpv4Mapped =
    hextets.slice(0, 5).every((value) => value === 0) && hextets[5] === 0xffff;
  if (isIpv4Mapped) {
    return true;
  }

  const first = hextets[0];
  if ((first & 0xfe00) === 0xfc00) {
    return true;
  }
  if ((first & 0xffc0) === 0xfe80) {
    return true;
  }
  if ((first & 0xff00) === 0xff00) {
    return true;
  }
  return false;
}

function isBlockedIpAddress(address: string): boolean {
  if (isIPv4(address)) {
    return isBlockedIpv4(address);
  }
  if (isIPv6(address)) {
    return isBlockedIpv6(address);
  }
  return true;
}

export async function validateSafeMediaUrl(rawUrl: string): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch (error) {
    if (error instanceof TypeError) {
      throw new WorkerError("INVALID_URL", 400, "Malformed media URL.");
    }
    throw error;
  }

  if (parsed.protocol !== "https:") {
    throw new WorkerError(
      "INVALID_URL",
      400,
      "Only HTTPS media URLs are permitted.",
    );
  }

  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new WorkerError(
      "INVALID_URL",
      400,
      "Credentials in media URLs are not permitted.",
    );
  }

  if (parsed.port !== "" && parsed.port !== "443") {
    throw new WorkerError(
      "INVALID_URL",
      400,
      "Non-standard ports are not permitted.",
    );
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!ALL_ALLOWED_HOSTS.has(hostname)) {
    throw new WorkerError(
      "SSRF_BLOCKED",
      403,
      "Media host is not in the allowlist.",
      { hostname },
    );
  }

  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await lookup(hostname, { all: true, verbatim: true });
  } catch (error) {
    const code =
      error instanceof Error && "code" in error && typeof error.code === "string"
        ? error.code
        : undefined;
    throw new WorkerError(
      "INVALID_URL",
      400,
      "Unable to resolve media host DNS record.",
      { hostname, dnsCode: code },
    );
  }

  if (addresses.length === 0) {
    throw new WorkerError(
      "SSRF_BLOCKED",
      403,
      "Media host resolved to no addresses.",
      { hostname },
    );
  }

  for (const record of addresses) {
    if (isBlockedIpAddress(record.address)) {
      throw new WorkerError(
        "SSRF_BLOCKED",
        403,
        "Media host resolved to a blocked IP range.",
        { hostname },
      );
    }
  }

  return parsed.toString();
}

export async function assertPublicRedirectUrl(rawUrl: string): Promise<string> {
  return validateSafeMediaUrl(rawUrl);
}

export function assertUrlMatchesPlatform(rawUrl: string, platform: Platform): void {
  let hostname: string;
  try {
    hostname = new URL(rawUrl).hostname.toLowerCase();
  } catch (error) {
    if (error instanceof TypeError) {
      throw new WorkerError("INVALID_URL", 400, "Malformed media URL.");
    }
    throw error;
  }

  const allowedHosts = PLATFORM_ALLOWED_HOSTS[platform];
  if (!allowedHosts.has(hostname)) {
    throw new WorkerError(
      "INVALID_URL",
      400,
      "Media URL host does not match the requested platform.",
      { hostname, platform },
    );
  }
}
