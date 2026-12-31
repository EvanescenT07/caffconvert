import { and, count, desc, eq, ilike, or, type SQL } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { conversionJobs } from "@/lib/db/schema";
import { AppError, toErrorResponse } from "@/lib/errors";
import type { HistoryItem, OutputFormat, Platform } from "@/lib/types/domain";
import {
  NO_STORE_HEADERS,
  requireSession,
} from "@/app/api/_lib/auth-helpers";
import {
  isJobActiveAndDownloadable,
  resolveEffectiveStatus,
} from "@/app/api/_lib/job-helpers";

const VALID_PLATFORMS = new Set<Platform>([
  "youtube",
  "tiktok",
  "instagram_story",
]);
const VALID_FORMATS = new Set<OutputFormat>(["mp3", "mp4", "image"]);

function parsePositiveInt(
  raw: string | null,
  fallback: number,
  max: number
): number {
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new AppError("VALIDATION_ERROR", 400, "Invalid pagination parameter.");
  }
  return Math.min(parsed, max);
}

function escapeIlikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const session = await requireSession(request);
    const params = request.nextUrl.searchParams;

    const page = parsePositiveInt(params.get("page"), 1, 10_000);
    const limit = parsePositiveInt(params.get("limit"), 20, 50);
    const platformParam = params.get("platform")?.trim() ?? "all";
    const formatParam = params.get("format")?.trim() ?? "all";
    const queryParam = params.get("q")?.trim() ?? "";

    const filters: SQL[] = [
      eq(conversionJobs.userId, session.sub),
      eq(conversionJobs.isHidden, false),
    ];

    if (platformParam !== "all") {
      if (!VALID_PLATFORMS.has(platformParam as Platform)) {
        throw new AppError("VALIDATION_ERROR", 400, "Invalid platform filter.");
      }
      filters.push(eq(conversionJobs.platform, platformParam as Platform));
    }

    if (formatParam !== "all") {
      if (!VALID_FORMATS.has(formatParam as OutputFormat)) {
        throw new AppError("VALIDATION_ERROR", 400, "Invalid format filter.");
      }
      filters.push(eq(conversionJobs.outputFormat, formatParam as OutputFormat));
    }

    if (queryParam.length > 0) {
      const pattern = `%${escapeIlikePattern(queryParam.slice(0, 120))}%`;
      const searchFilter = or(
        ilike(conversionJobs.title, pattern),
        ilike(conversionJobs.sourceUrl, pattern)
      );
      if (searchFilter) {
        filters.push(searchFilter);
      }
    }

    const db = getDb();
    const whereClause = and(...filters);
    const offset = (page - 1) * limit;

    const [totalResult, rows] = await Promise.all([
      db.select({ total: count() }).from(conversionJobs).where(whereClause),
      db
        .select({
          id: conversionJobs.id,
          platform: conversionJobs.platform,
          sourceUrl: conversionJobs.sourceUrl,
          sourceId: conversionJobs.sourceId,
          title: conversionJobs.title,
          thumbnailUrl: conversionJobs.thumbnailUrl,
          durationSec: conversionJobs.durationSec,
          outputFormat: conversionJobs.outputFormat,
          quality: conversionJobs.quality,
          status: conversionJobs.status,
          storageKey: conversionJobs.storageKey,
          fileSizeBytes: conversionJobs.fileSizeBytes,
          createdAt: conversionJobs.createdAt,
          expiresAt: conversionJobs.expiresAt,
        })
        .from(conversionJobs)
        .where(whereClause)
        .orderBy(desc(conversionJobs.createdAt))
        .limit(limit)
        .offset(offset),
    ]);

    const total = Number(totalResult[0]?.total ?? 0);
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
    const nowMs = Date.now();

    const items: HistoryItem[] = rows.map((row) => ({
      id: row.id,
      platform: row.platform,
      sourceUrl: row.sourceUrl,
      sourceId: row.sourceId,
      title: row.title,
      thumbnailUrl: row.thumbnailUrl,
      durationSec: row.durationSec,
      outputFormat: row.outputFormat,
      quality: row.quality,
      status: resolveEffectiveStatus(row.status, row.expiresAt, nowMs),
      fileSizeBytes: row.fileSizeBytes,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      canInstantRedownload: isJobActiveAndDownloadable(
        row.status,
        row.storageKey,
        row.expiresAt,
        nowMs
      ),
    }));

    return NextResponse.json(
      {
        items,
        pagination: {
          page,
          limit,
          total,
          totalPages,
          hasNext: page * limit < total,
        },
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
