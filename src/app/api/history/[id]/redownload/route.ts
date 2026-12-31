import { and, eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { conversionJobs } from "@/lib/db/schema";
import { AppError, isAppError, toErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { signDownloadToken } from "@/lib/security/jwt";
import {
  checkJobCreationLimits,
  computeRequesterHash,
  extractClientIp,
} from "@/lib/security/rate-limit";
import { dispatchWorkerJob } from "@/lib/worker-client";
import {
  NO_STORE_HEADERS,
  assertValidUuid,
  requireSession,
} from "@/app/api/_lib/auth-helpers";
import {
  assertPlatformEnabled,
  isJobActiveAndDownloadable,
} from "@/app/api/_lib/job-helpers";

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
    const [job] = await db
      .select()
      .from(conversionJobs)
      .where(
        and(
          eq(conversionJobs.id, id),
          eq(conversionJobs.userId, session.sub),
          eq(conversionJobs.isHidden, false)
        )
      )
      .limit(1);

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

    await assertPlatformEnabled(db, job.platform);

    const requesterHash = computeRequesterHash(extractClientIp(request));
    await checkJobCreationLimits(db, {
      userId: session.sub,
      requesterHash,
      isAuthenticated: true,
    });

    const [clonedJob] = await db
      .insert(conversionJobs)
      .values({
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
      })
      .returning({ id: conversionJobs.id });

    try {
      await dispatchWorkerJob({
        jobId: clonedJob.id,
        url: job.sourceUrl,
        platform: job.platform,
        outputFormat: job.outputFormat,
        quality: job.quality,
      });
    } catch (dispatchError) {
      const errorCode = isAppError(dispatchError)
        ? dispatchError.code
        : "WORKER_UNAVAILABLE";
      const errorMessage = isAppError(dispatchError)
        ? dispatchError.message
        : "Media worker is unavailable.";

      try {
        await db
          .update(conversionJobs)
          .set({
            status: "failed",
            errorCode,
            errorMessage,
            updatedAt: new Date(),
          })
          .where(eq(conversionJobs.id, clonedJob.id));
      } catch (updateError) {
        logger.warn(
          "Failed marking reconvert job as failed after worker error",
          { jobId: clonedJob.id },
          updateError
        );
      }

      if (isAppError(dispatchError)) {
        throw dispatchError;
      }
      throw new AppError(
        "WORKER_UNAVAILABLE",
        503,
        "Media worker failed to accept the reconversion job."
      );
    }

    return NextResponse.json(
      { mode: "reconvert", jobId: clonedJob.id },
      { status: 202, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
