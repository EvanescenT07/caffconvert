import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { AppError, toErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { getSessionFromRequest } from "@/lib/security/cookies";
import { signDownloadToken } from "@/lib/security/jwt";
import type { JobStatusResponse } from "@/lib/types/domain";
import { requestWorkerCancel } from "@/lib/worker-client";
import {
  NO_STORE_HEADERS,
  assertValidUuid,
} from "@/app/api/_lib/auth-helpers";
import {
  isJobActiveAndDownloadable,
  resolveEffectiveStatus,
  resolveJobStage,
  toSafeNumber,
  verifyJobOwnership,
} from "@/app/api/_lib/job-helpers";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(
  request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    assertValidUuid(id);

    const session = await getSessionFromRequest(request);
    const db = getDb();
    const job = await db.conversionJob.findUnique({ where: { id } });

    if (!job) {
      throw new AppError("NOT_FOUND", 404, "Conversion job not found.");
    }

    if (!verifyJobOwnership(job, session, request)) {
      throw new AppError("FORBIDDEN", 403, "You do not have access to this job.");
    }

    const nowMs = Date.now();
    const effectiveStatus = resolveEffectiveStatus(job.status, job.expiresAt, nowMs);

    if (job.status === "completed" && effectiveStatus === "expired") {
      try {
        await db.conversionJob.updateMany({
          where: { id: job.id, status: "completed" },
          data: { status: "expired" },
        });
      } catch (error) {
        logger.warn("Failed persisting expired job status", { jobId: job.id }, error);
      }
    }

    let downloadUrl: string | null = null;
    if (isJobActiveAndDownloadable(job.status, job.storageKey, job.expiresAt, nowMs)) {
      const downloadToken = await signDownloadToken({
        jobId: job.id,
        storageKey: job.storageKey!,
        requesterHash: job.requesterHash,
      });
      downloadUrl = `/api/jobs/${job.id}/download?token=${encodeURIComponent(downloadToken)}`;
    }

    const payload: JobStatusResponse = {
      id: job.id,
      platform: job.platform,
      outputFormat: job.outputFormat,
      quality: job.quality,
      title: job.title,
      thumbnailUrl: job.thumbnailUrl,
      durationSec: job.durationSec,
      status: effectiveStatus,
      progressPct: job.progressPct,
      stage: resolveJobStage(effectiveStatus, job.progressPct),
      fileSizeBytes: toSafeNumber(job.fileSizeBytes),
      downloadUrl,
      errorCode: job.errorCode,
      errorMessage: job.errorMessage,
      expiresAt: job.expiresAt ? job.expiresAt.toISOString() : null,
      createdAt: job.createdAt.toISOString(),
      updatedAt: job.updatedAt.toISOString(),
    };

    return NextResponse.json(payload, {
      status: 200,
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function DELETE(
  request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    assertValidUuid(id);

    const session = await getSessionFromRequest(request);
    const db = getDb();
    const job = await db.conversionJob.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        requesterHash: true,
        status: true,
        expiresAt: true,
      },
    });

    if (!job) {
      throw new AppError("NOT_FOUND", 404, "Conversion job not found.");
    }

    if (!verifyJobOwnership(job, session, request)) {
      throw new AppError("FORBIDDEN", 403, "You do not have access to this job.");
    }

    const cancelled = await db.conversionJob.updateMany({
      where: {
        id: job.id,
        status: { in: ["queued", "processing"] },
      },
      data: {
        status: "cancelled",
        errorCode: "CANCELLED",
        errorMessage: "Job cancelled by user.",
      },
    });

    if (cancelled.count > 0) {
      try {
        await requestWorkerCancel(job.id);
      } catch (error) {
        logger.warn("Best-effort worker cancel failed", { jobId: job.id }, error);
      }
      return NextResponse.json(
        { id: job.id, status: "cancelled" },
        { status: 200, headers: NO_STORE_HEADERS }
      );
    }

    const finalStatus = resolveEffectiveStatus(job.status, job.expiresAt, Date.now());
    return NextResponse.json(
      { id: job.id, status: finalStatus },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
