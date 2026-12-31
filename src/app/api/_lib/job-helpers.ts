import { eq } from "drizzle-orm";
import type { DbClient } from "@/lib/db";
import { platformHealth } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";
import { computeRequesterHash, extractClientIp } from "@/lib/security/rate-limit";
import type {
  AuthSession,
  JobStatus,
  OutputFormat,
  Platform,
} from "@/lib/types/domain";
import { safeStringEqual } from "@/app/api/_lib/auth-helpers";

const ALLOWED_FORMATS: Record<Platform, Partial<Record<OutputFormat, ReadonlySet<string>>>> = {
  youtube: {
    mp3: new Set(["128k", "192k", "320k"]),
    mp4: new Set(["360p", "720p", "1080p"]),
  },
  tiktok: {
    mp3: new Set(["128k", "192k"]),
    mp4: new Set(["sd", "hd"]),
  },
  instagram_story: {
    // Worker emits "original" while legacy/client callers may pass "hd", "sd", or "orig".
    mp4: new Set(["original", "hd", "sd"]),
    image: new Set(["original", "orig"]),
  },
};

const FORMAT_EXTENSIONS: Record<OutputFormat, string> = {
  mp3: "mp3",
  mp4: "mp4",
  image: "jpg",
};

export function assertFormatAndQualityAllowed(
  platform: Platform,
  outputFormat: OutputFormat,
  quality: string
): void {
  const platformFormats = ALLOWED_FORMATS[platform];
  const allowedQualities = platformFormats[outputFormat];
  if (!allowedQualities || !allowedQualities.has(quality)) {
    throw new AppError(
      "VALIDATION_ERROR",
      400,
      `Format '${outputFormat}' with quality '${quality}' is not allowed for ${platform}.`
    );
  }
}

export async function assertPlatformEnabled(
  db: DbClient,
  platform: Platform
): Promise<void> {
  const [row] = await db
    .select({
      isEnabled: platformHealth.isEnabled,
      statusNote: platformHealth.statusNote,
    })
    .from(platformHealth)
    .where(eq(platformHealth.platform, platform))
    .limit(1);

  if (row && !row.isEnabled) {
    throw new AppError(
      "PLATFORM_DISABLED",
      503,
      row.statusNote ?? `Platform '${platform}' is temporarily disabled.`
    );
  }
}

export function sanitizeHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch (error) {
    if (error instanceof TypeError) {
      return null;
    }
    throw error;
  }
}

export function resolveEffectiveStatus(
  status: JobStatus,
  expiresAt: Date | null,
  nowMs = Date.now()
): JobStatus {
  if (status === "completed" && (!expiresAt || expiresAt.getTime() <= nowMs)) {
    return "expired";
  }
  return status;
}

export function isJobActiveAndDownloadable(
  status: JobStatus,
  storageKey: string | null,
  expiresAt: Date | null,
  nowMs = Date.now()
): boolean {
  return (
    status === "completed" &&
    typeof storageKey === "string" &&
    storageKey.length > 0 &&
    expiresAt !== null &&
    expiresAt.getTime() > nowMs
  );
}

export function verifyJobOwnership(
  job: { userId: string | null; requesterHash: string },
  session: AuthSession | null,
  request: Request
): boolean {
  if (job.userId !== null) {
    return session !== null && session.sub === job.userId;
  }
  const requesterHash = computeRequesterHash(extractClientIp(request));
  return safeStringEqual(job.requesterHash, requesterHash);
}

export function resolveJobStage(effectiveStatus: JobStatus, progressPct: number): string {
  switch (effectiveStatus) {
    case "queued":
      return "queued";
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "cancelled":
      return "cancelled";
    case "expired":
      return "expired";
    case "processing":
      if (progressPct < 15) {
        return "fetching";
      }
      if (progressPct < 75) {
        return "downloading";
      }
      if (progressPct < 85) {
        return "converting";
      }
      if (progressPct < 98) {
        return "uploading";
      }
      return "finalizing";
  }
}

export function buildDownloadFilename(
  title: string | null,
  outputFormat: OutputFormat,
  fallbackId: string
): string {
  const ext = FORMAT_EXTENSIONS[outputFormat];
  const base = (title ?? "")
    .replace(/[\r\n"\\/:*?<>|\u0000-\u001F\u007F]/g, " ")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);

  return `${base || `caffconvert-${fallbackId.slice(0, 8)}`}.${ext}`;
}
