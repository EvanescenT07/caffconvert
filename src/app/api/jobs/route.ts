import { after, NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { AppError, isAppError, toErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { getSessionFromRequest } from "@/lib/security/cookies";
import {
  checkJobCreationLimits,
  computeRequesterHash,
  extractClientIp,
} from "@/lib/security/rate-limit";
import { validateMediaUrl } from "@/lib/security/url-validator";
import { dispatchWorkerJob, isWorkerConfigured } from "@/lib/worker-client";
import { NO_STORE_HEADERS, parseJsonBody } from "@/app/api/_lib/auth-helpers";
import {
  assertFormatAndQualityAllowed,
  assertPlatformEnabled,
  sanitizeHttpsUrl,
} from "@/app/api/_lib/job-helpers";

export const maxDuration = 300;

const createJobSchema = z.object({
  url: z.string().trim().min(1).max(2048),
  platform: z.enum(["youtube", "tiktok", "instagram_story"]),
  outputFormat: z.enum(["mp3", "mp4", "image"]),
  quality: z.string().trim().min(1).max(24),
  title: z.string().trim().max(500).nullable().optional(),
  thumbnailUrl: z.string().trim().max(2048).nullable().optional(),
  durationSec: z.number().int().min(0).nullable().optional(),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const session = await getSessionFromRequest(request);
    const rawBody = await parseJsonBody(request);
    const parsed = createJobSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", 400, "Invalid job request payload.");
    }

    const validated = validateMediaUrl(parsed.data.url);
    if (validated.platform !== parsed.data.platform) {
      throw new AppError(
        "VALIDATION_ERROR",
        400,
        "Media URL does not match the selected platform."
      );
    }

    assertFormatAndQualityAllowed(
      parsed.data.platform,
      parsed.data.outputFormat,
      parsed.data.quality
    );

    if (!isWorkerConfigured()) {
      throw new AppError(
        "WORKER_UNAVAILABLE",
        503,
        "Media worker is not configured."
      );
    }

    const db = getDb();
    await assertPlatformEnabled(db, parsed.data.platform);

    const requesterHash = computeRequesterHash(extractClientIp(request));
    await checkJobCreationLimits(db, {
      userId: session?.sub ?? null,
      requesterHash,
      isAuthenticated: session !== null,
    });

    const createdJob = await db.conversionJob.create({
      data: {
        userId: session?.sub ?? null,
        platform: parsed.data.platform,
        sourceUrl: validated.normalizedUrl,
        sourceId: validated.sourceId,
        title: parsed.data.title && parsed.data.title.length > 0 ? parsed.data.title : null,
        thumbnailUrl: sanitizeHttpsUrl(parsed.data.thumbnailUrl),
        durationSec: parsed.data.durationSec ?? null,
        outputFormat: parsed.data.outputFormat,
        quality: parsed.data.quality,
        status: "queued",
        progressPct: 0,
        requesterHash,
      },
      select: { id: true },
    });

    const jobId = createdJob.id;
    const jobPayload = {
      jobId,
      url: validated.normalizedUrl,
      platform: parsed.data.platform,
      outputFormat: parsed.data.outputFormat,
      quality: parsed.data.quality,
    };

    // Keep the serverless invocation alive for the awaited worker call while returning 202 immediately.
    after(async () => {
      try {
        await dispatchWorkerJob(jobPayload);
      } catch (dispatchError) {
        const errorCode = isAppError(dispatchError)
          ? dispatchError.code
          : "WORKER_UNAVAILABLE";
        const errorMessage = isAppError(dispatchError)
          ? dispatchError.message
          : "Media worker is unavailable.";

        logger.error("Background worker dispatch failed", { jobId, errorCode }, dispatchError);

        try {
          await db.conversionJob.updateMany({
            where: {
              id: jobId,
              status: { in: ["queued", "processing"] },
            },
            data: {
              status: "failed",
              errorCode,
              errorMessage,
            },
          });
        } catch (updateError) {
          logger.warn(
            "Failed marking job as failed after worker dispatch error",
            { jobId },
            updateError
          );
        }
      }
    });

    return NextResponse.json(
      { jobId, status: "queued" },
      { status: 202, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
