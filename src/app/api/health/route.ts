import { asc } from "drizzle-orm";
import { NextResponse } from "next/server";
import { checkDbConnection, getDb } from "@/lib/db";
import { platformHealth } from "@/lib/db/schema";
import { logger } from "@/lib/logger";
import type {
  PlatformHealthItem,
  PlatformHealthStatus,
} from "@/lib/types/domain";
import { isWorkerConfigured } from "@/lib/worker-client";
import { NO_STORE_HEADERS } from "@/app/api/_lib/auth-helpers";

function normalizePlatformStatus(raw: string): PlatformHealthStatus {
  if (raw === "degraded" || raw === "maintenance") {
    return raw;
  }
  return "operational";
}

export async function GET(): Promise<NextResponse> {
  const checkedAt = new Date().toISOString();
  const database = await checkDbConnection();
  const worker = isWorkerConfigured() ? "configured" : "unconfigured";

  let platforms: PlatformHealthItem[] = [];
  if (database === "connected") {
    try {
      const rows = await getDb()
        .select()
        .from(platformHealth)
        .orderBy(asc(platformHealth.platform));

      platforms = rows.map((row) => ({
        platform: row.platform,
        isEnabled: row.isEnabled,
        status: normalizePlatformStatus(row.status),
        statusNote: row.statusNote,
        updatedAt: row.updatedAt.toISOString(),
      }));
    } catch (error) {
      logger.warn("Failed loading platform_health rows for /api/health", undefined, error);
    }
  }

  const ok = database === "connected" && worker === "configured";
  const httpStatus = database === "unavailable" ? 503 : 200;

  return NextResponse.json(
    {
      ok,
      database,
      worker,
      platforms,
      timestamp: checkedAt,
      checkedAt,
    },
    { status: httpStatus, headers: NO_STORE_HEADERS }
  );
}
