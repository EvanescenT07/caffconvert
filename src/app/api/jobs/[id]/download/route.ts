import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { conversionJobs } from "@/lib/db/schema";
import { AppError, toErrorResponse } from "@/lib/errors";
import { getSessionFromRequest } from "@/lib/security/cookies";
import { verifyDownloadToken } from "@/lib/security/jwt";
import { computeRequesterHash, extractClientIp } from "@/lib/security/rate-limit";
import { createPresignedDownloadUrl } from "@/lib/storage/r2";
import {
  assertValidUuid,
  safeStringEqual,
} from "@/app/api/_lib/auth-helpers";
import {
  buildDownloadFilename,
  isJobActiveAndDownloadable,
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

    const token = request.nextUrl.searchParams.get("token");
    if (!token) {
      throw new AppError("UNAUTHORIZED", 401, "Download token is required.");
    }

    const payload = await verifyDownloadToken(token);
    if (payload.jobId !== id) {
      throw new AppError("FORBIDDEN", 403, "Download token does not match job.");
    }

    const session = await getSessionFromRequest(request);
    const db = getDb();
    const [job] = await db
      .select({
        id: conversionJobs.id,
        userId: conversionJobs.userId,
        title: conversionJobs.title,
        outputFormat: conversionJobs.outputFormat,
        status: conversionJobs.status,
        storageKey: conversionJobs.storageKey,
        requesterHash: conversionJobs.requesterHash,
        expiresAt: conversionJobs.expiresAt,
      })
      .from(conversionJobs)
      .where(eq(conversionJobs.id, id))
      .limit(1);

    if (!job) {
      throw new AppError("NOT_FOUND", 404, "Conversion job not found.");
    }

    if (!isJobActiveAndDownloadable(job.status, job.storageKey, job.expiresAt, Date.now())) {
      throw new AppError("NOT_FOUND", 410, "Download link has expired.");
    }

    if (!safeStringEqual(job.storageKey!, payload.storageKey)) {
      throw new AppError("FORBIDDEN", 403, "Download token storage key mismatch.");
    }

    if (job.userId !== null) {
      if (!session || session.sub !== job.userId) {
        throw new AppError("FORBIDDEN", 403, "You do not have access to this file.");
      }
    } else {
      const tokenMatchesJob = safeStringEqual(job.requesterHash, payload.requesterHash);
      const currentRequesterHash = computeRequesterHash(extractClientIp(request));
      const isSameRequester = safeStringEqual(currentRequesterHash, payload.requesterHash);
      if (!tokenMatchesJob || !isSameRequester) {
        throw new AppError("FORBIDDEN", 403, "Requester is not authorized to download this file.");
      }
    }

    const filename = buildDownloadFilename(job.title, job.outputFormat, job.id);
    const presignedUrl = await createPresignedDownloadUrl(
      job.storageKey!,
      filename,
      300
    );

    const response = NextResponse.redirect(presignedUrl, 302);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    return toErrorResponse(error);
  }
}
