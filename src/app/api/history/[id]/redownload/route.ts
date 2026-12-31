import { after, NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { AppError, isAppError, toErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { signDownloadToken } from "@/lib/security/jwt";
import {
  checkJobCreationLimits,
  computeRequesterHash,
  extractClientIp,
} from "@/lib/security/rate-limit";
import { dispatchWorkerJob, isWorkerConfigured } from "@/lib/worker-client";
import {
  NO_STORE_HEADERS,
  assertValidUuid,
  requireSession,
} from "@/app/api/_lib/auth-helpers";
import {
  assertPlatformEnabled,
  isJobActiveAndDownloadable,
} from "@/app/api/_lib/job-helpers";

export const maxDuration = 300;

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(
  request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  try {
    const session = await requireSession(request);
    const { id } = await context.params;
    assertValidUuid(id);

    const db = getDb();
    const job = await db.conversionJob.findFirst({
      where: {
        id,
        userId: session.sub,
        isHidden: false,
      },
    });

    if (!job) {
      throw new AppError("NOT_FOUND", 404, "History item not found.");
    }

    if (
      isJobActiveAndDownloadable(job.status, job.storageKey, job.expiresAt, Date.now())
    ) {
      const downloadToken = await signDownloadToken({
        jobId: job.id,
        storageKey: job.storageKey!,
        requesterHash: job.requesterHash,
      });

      return NextResponse.json(
        {
          mode: "instant",
          downloadUrl: `/api/jobs/${job.id}/download?token=${encodeURIComponent(downloadToken)}`,
          expiresAt: job.expiresAt ? job.expiresAt.toISOString() : null,
        },
        { status: 200, headers: NO_STORE_HEADERS }
      );
    }

    if (!isWorkerConfigured()) {
      throw new AppError(
        "WORKER_UNAVAILABLE",
        503,
        "Media worker is not configured."
      );
    }

    await assertPlatformEnabled(db, job.platform);

    const requesterHash = computeRequesterHash(extractClientIp(request));
    await checkJobCreationLimits(db, {
      userId: session.sub,
      requesterHash,
      isAuthenticated: true,
    });

    const clonedJob = await db.conversionJob.create({
      data: {
        userId: session.sub,
        platform: job.platform,
        sourceUrl: job.sourceUrl,
        sourceId: job.sourceId,
        title: job.title,
        thumbnailUrl: job.thumbnailUrl,
        durationSec: job.durationSec,
        outputFormat: job.outputFormat,
        quality: job.quality,
        status: "queued",
        progressPct: 0,
        requesterHash,
      },
      select: { id: true },
    });

    const jobId = clonedJob.id;
    const jobPayload = {
      jobId,
      url: job.sourceUrl,
      platform: job.platform,
      outputFormat: job.outputFormat,
      quality: job.quality,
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

        logger.error("Background reconvert dispatch failed", { jobId, errorCode }, dispatchError);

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
            "Failed marking reconvert job as failed after worker error",
            { jobId },
            updateError
          );
        }
      }
    });

    return NextResponse.json(
      { mode: "reconvert", jobId },
      { status: 202, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
