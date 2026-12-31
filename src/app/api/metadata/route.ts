import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { AppError, toErrorResponse } from "@/lib/errors";
import { getSessionFromRequest } from "@/lib/security/cookies";
import {
  checkMetadataRateLimit,
  extractClientIp,
} from "@/lib/security/rate-limit";
import { validateMediaUrl } from "@/lib/security/url-validator";
import { requestWorkerMetadata } from "@/lib/worker-client";
import { NO_STORE_HEADERS, parseJsonBody } from "@/app/api/_lib/auth-helpers";
import { assertPlatformEnabled } from "@/app/api/_lib/job-helpers";

export const maxDuration = 60;

const metadataRequestSchema = z.object({
  url: z.string().trim().min(1).max(2048),
});

function buildMetadataRateLimitKey(
  request: NextRequest,
  userId: string | null
): string {
  if (userId) {
    return `user:${userId}`;
  }
  const salt = process.env.IP_HASH_SALT?.trim() ?? "";
  const ip = extractClientIp(request);
  const digest = createHash("sha256").update(`${salt}:${ip}`).digest("hex");
  return `ip:${digest}`;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const session = await getSessionFromRequest(request);
    const rateLimitKey = buildMetadataRateLimitKey(
      request,
      session?.sub ?? null
    );
    checkMetadataRateLimit(rateLimitKey, session !== null);

    const rawBody = await parseJsonBody(request);
    const parsed = metadataRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new AppError("INVALID_URL", 400, "A valid media URL is required.");
    }

    const validated = validateMediaUrl(parsed.data.url);
    if (isDatabaseConfigured()) {
      await assertPlatformEnabled(getDb(), validated.platform);
    }

    const metadata = await requestWorkerMetadata(
      validated.normalizedUrl,
      validated.platform,
      validated.sourceId
    );

    return NextResponse.json(metadata, {
      status: 200,
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
