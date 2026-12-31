import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { conversionJobs } from "@/lib/db/schema";
import { AppError, toErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { verifyWorkerWebhookToken } from "@/lib/security/jwt";
import {
  NO_STORE_HEADERS,
  isValidUuid,
  parseJsonBody,
} from "@/app/api/_lib/auth-helpers";
import { sanitizeHttpsUrl } from "@/app/api/_lib/job-helpers";

const DEFAULT_FALLBACK_TTL_MS = 30 * 60 * 1000;
const TERMINAL_STATUSES = new Set([
  "completed",
  "cancelled",
  "failed",
  "expired",
]);

const workerWebhookSchema = z.object({
  jobId: z.string().refine(isValidUuid, "Invalid jobId format."),
  status: z.enum(["processing", "completed", "failed", "cancelled"]),
  progressPct: z.number().finite().min(0).max(100),
  stage: z.string().max(64).optional(),
  title: z.string().max(500).optional(),
  thumbnailUrl: z.string().max(2048).optional(),
  durationSec: z.number().int().min(0).max(86_400).optional(),
  fileSizeBytes: z.number().int().min(0).optional(),
  storageKey: z.string().max(512).optional(),
  errorCode: z.string().max(64).optional(),
  errorMessage: z.string().max(1000).optional(),
  expiresAt: z.iso.datetime({ offset: true }).optional(),
});

function extractBearerToken(authorizationHeader: string | null): string {
  if (!authorizationHeader) {
    throw new AppError("UNAUTHORIZED", 401, "Missing Authorization header.");
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authorizationHeader.trim());
  if (!match) {
    throw new AppError("UNAUTHORIZED", 401, "Invalid Authorization header format.");
  }
  return match[1];
}

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const token = extractBearerToken(request.headers.get("authorization"));
    const jwtPayload = await verifyWorkerWebhookToken(token);

    const rawBody = await parseJsonBody(request);
    const parsed = workerWebhookSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", 400, "Invalid worker webhook payload.");
    }

    const payload = parsed.data;
    if (payload.jobId !== jwtPayload.jobId) {
      throw new AppError("FORBIDDEN", 403, "Webhook token jobId mismatch.");
    }

    if (payload.status === "completed") {
      if (
        !payload.storageKey ||
        !payload.storageKey.startsWith(`jobs/${payload.jobId}/`) ||
        payload.storageKey.includes("..") ||
        payload.storageKey.includes("\\")
      ) {
        throw new AppError(
          "VALIDATION_ERROR",
          400,
          "Completed webhook requires a valid job-scoped storageKey."
        );
      }
    }

    const db = getDb();
    const [existing] = await db
      .select({
        id: conversionJobs.id,
        status: conversionJobs.status,
        progressPct: conversionJobs.progressPct,
      })
      .from(conversionJobs)
      .where(eq(conversionJobs.id, payload.jobId))
      .limit(1);

    if (!existing) {
      throw new AppError("NOT_FOUND", 404, "Target conversion job not found.");
    }

    // Never overwrite a terminal job state (including user cancellations).
    if (TERMINAL_STATUSES.has(existing.status)) {
      logger.debug("Ignoring stale worker webhook for terminal job", {
        jobId: existing.id,
        currentStatus: existing.status,
        incomingStatus: payload.status,
      });
      return NextResponse.json(
        { ok: true, ignored: true },
        { status: 200, headers: NO_STORE_HEADERS }
      );
    }

    const roundedPct = Math.max(0, Math.min(100, Math.round(payload.progressPct)));
    const nextProgress =
      payload.status === "completed"
        ? 100
        : Math.max(existing.progressPct, roundedPct);

    const updateFields: Partial<typeof conversionJobs.$inferInsert> = {
      status: payload.status,
      progressPct: nextProgress,
      updatedAt: new Date(),
    };

    if (payload.title !== undefined && payload.title.trim().length > 0) {
      updateFields.title = payload.title.trim();
    }
    if (payload.thumbnailUrl !== undefined) {
      const safeThumb = sanitizeHttpsUrl(payload.thumbnailUrl);
      if (safeThumb) {
        updateFields.thumbnailUrl = safeThumb;
      }
    }
    if (payload.durationSec !== undefined) {
      updateFields.durationSec = payload.durationSec;
    }
    if (payload.fileSizeBytes !== undefined) {
      updateFields.fileSizeBytes = payload.fileSizeBytes;
    }
    if (payload.status === "completed" && payload.storageKey) {
      updateFields.storageKey = payload.storageKey;
      updateFields.expiresAt = payload.expiresAt
        ? new Date(payload.expiresAt)
        : new Date(Date.now() + DEFAULT_FALLBACK_TTL_MS);
    }
    if (payload.status === "failed" || payload.status === "cancelled") {
      updateFields.errorCode = payload.errorCode ?? null;
      updateFields.errorMessage = payload.errorMessage ?? null;
    }

    const [updated] = await db
      .update(conversionJobs)
      .set(updateFields)
      .where(
        and(
          eq(conversionJobs.id, payload.jobId),
          inArray(conversionJobs.status, ["queued", "processing"])
        )
      )
      .returning({ id: conversionJobs.id });

    if (!updated) {
      return NextResponse.json(
        { ok: true, ignored: true },
        { status: 200, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      { ok: true },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
