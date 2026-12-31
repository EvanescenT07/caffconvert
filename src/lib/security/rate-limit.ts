import { createHash } from "node:crypto";
import { and, count, eq, gte, inArray } from "drizzle-orm";
import type { DbClient } from "@/lib/db";
import { conversionJobs } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";

const METADATA_WINDOW_MS = 60_000;
const METADATA_LIMIT_GUEST = 15;
const METADATA_LIMIT_AUTH = 30;
const MAX_TRACKED_KEYS = 5000;

const JOB_WINDOW_MS = 10 * 60_000;
const JOB_WINDOW_LIMIT_GUEST = 5;
const JOB_WINDOW_LIMIT_AUTH = 10;
const ACTIVE_JOB_LIMIT_GUEST = 2;
const ACTIVE_JOB_LIMIT_AUTH = 3;

const metadataHits = new Map<string, number[]>();

export function computeRequesterHash(ip: string): string {
  const salt = process.env.IP_HASH_SALT;
  if (typeof salt !== "string" || salt.trim().length === 0) {
    throw new AppError("CONFIG_MISSING", 500, "IP_HASH_SALT is not configured.");
  }
  return createHash("sha256").update(`${salt.trim()}:${ip.trim()}`).digest("hex");
}

export function extractClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const firstIp = forwarded.split(",")[0]?.trim();
    if (firstIp) {
      return firstIp;
    }
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  return realIp && realIp.length > 0 ? realIp : "unknown";
}

function pruneExpiredKeys(nowMs: number): void {
  if (metadataHits.size < MAX_TRACKED_KEYS) {
    return;
  }
  const cutoff = nowMs - METADATA_WINDOW_MS;
  for (const [key, timestamps] of metadataHits.entries()) {
    const active = timestamps.filter((ts) => ts > cutoff);
    if (active.length === 0) {
      metadataHits.delete(key);
    } else {
      metadataHits.set(key, active);
    }
  }
}

export function checkMetadataRateLimit(key: string, isAuthenticated: boolean): void {
  const nowMs = Date.now();
  const cutoff = nowMs - METADATA_WINDOW_MS;
  const limit = isAuthenticated ? METADATA_LIMIT_AUTH : METADATA_LIMIT_GUEST;

  pruneExpiredKeys(nowMs);

  const recent = (metadataHits.get(key) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= limit) {
    const oldestInWindow = recent[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldestInWindow + METADATA_WINDOW_MS - nowMs) / 1000));
    throw new AppError("RATE_LIMITED", 429, "Metadata rate limit exceeded.", { retryAfterSec });
  }

  recent.push(nowMs);
  metadataHits.set(key, recent);
}

export interface JobLimitParams {
  userId: string | null;
  requesterHash: string;
  isAuthenticated: boolean;
}

export async function checkJobCreationLimits(db: DbClient, params: JobLimitParams): Promise<void> {
  const windowStart = new Date(Date.now() - JOB_WINDOW_MS);
  const useUserScope = params.isAuthenticated && params.userId !== null;
  const scopeFilter = useUserScope
    ? eq(conversionJobs.userId, params.userId!)
    : eq(conversionJobs.requesterHash, params.requesterHash);

  const windowLimit = useUserScope ? JOB_WINDOW_LIMIT_AUTH : JOB_WINDOW_LIMIT_GUEST;
  const activeLimit = useUserScope ? ACTIVE_JOB_LIMIT_AUTH : ACTIVE_JOB_LIMIT_GUEST;

  const [recentResult, activeResult] = await Promise.all([
    db
      .select({ total: count() })
      .from(conversionJobs)
      .where(and(scopeFilter, gte(conversionJobs.createdAt, windowStart))),
    db
      .select({ total: count() })
      .from(conversionJobs)
      .where(and(scopeFilter, inArray(conversionJobs.status, ["queued", "processing"]))),
  ]);

  const recentCount = Number(recentResult[0]?.total ?? 0);
  if (recentCount >= windowLimit) {
    throw new AppError("RATE_LIMITED", 429, "Conversion quota exceeded for the current 10-minute window.", {
      retryAfterSec: 60,
      windowLimit,
    });
  }

  const activeCount = Number(activeResult[0]?.total ?? 0);
  if (activeCount >= activeLimit) {
    throw new AppError("RATE_LIMITED", 429, "Too many active conversion jobs running concurrently.", {
      retryAfterSec: 15,
      activeLimit,
    });
  }
}
