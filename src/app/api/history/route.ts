import { NextResponse, type NextRequest } from "next/server";
import { getDb, type Prisma } from "@/lib/db";
import { AppError, toErrorResponse } from "@/lib/errors";
import type { HistoryItem, OutputFormat, Platform } from "@/lib/types/domain";
import {
  NO_STORE_HEADERS,
  requireSession,
} from "@/app/api/_lib/auth-helpers";
import {
  isJobActiveAndDownloadable,
  resolveEffectiveStatus,
  toSafeNumber,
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

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const session = await requireSession(request);
    const params = request.nextUrl.searchParams;

    const page = parsePositiveInt(params.get("page"), 1, 10_000);
    const limit = parsePositiveInt(params.get("limit"), 20, 50);
    const platformParam = params.get("platform")?.trim() ?? "all";
    const formatParam = params.get("format")?.trim() ?? "all";
    const queryParam = params.get("q")?.trim() ?? "";

    const where: Prisma.ConversionJobWhereInput = {
      userId: session.sub,
      isHidden: false,
    };

    if (platformParam !== "all") {
      if (!VALID_PLATFORMS.has(platformParam as Platform)) {
        throw new AppError("VALIDATION_ERROR", 400, "Invalid platform filter.");
      }
      where.platform = platformParam as Platform;
    }

    if (formatParam !== "all") {
      if (!VALID_FORMATS.has(formatParam as OutputFormat)) {
        throw new AppError("VALIDATION_ERROR", 400, "Invalid format filter.");
      }
      where.outputFormat = formatParam as OutputFormat;
    }

    if (queryParam.length > 0) {
      const searchText = queryParam.slice(0, 120);
      where.OR = [
        { title: { contains: searchText, mode: "insensitive" } },
        { sourceUrl: { contains: searchText, mode: "insensitive" } },
      ];
    }

    const db = getDb();
    const skip = (page - 1) * limit;

    const [total, rows] = await Promise.all([
      db.conversionJob.count({ where }),
      db.conversionJob.findMany({
        where,
        select: {
          id: true,
          platform: true,
          sourceUrl: true,
          sourceId: true,
          title: true,
          thumbnailUrl: true,
          durationSec: true,
          outputFormat: true,
          quality: true,
          status: true,
          storageKey: true,
          fileSizeBytes: true,
          createdAt: true,
          expiresAt: true,
        },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
    ]);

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
      fileSizeBytes: toSafeNumber(row.fileSizeBytes),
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
