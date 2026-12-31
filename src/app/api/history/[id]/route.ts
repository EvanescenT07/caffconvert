import { and, eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { conversionJobs } from "@/lib/db/schema";
import { AppError, toErrorResponse } from "@/lib/errors";
import {
  NO_STORE_HEADERS,
  assertValidUuid,
  requireSession,
} from "@/app/api/_lib/auth-helpers";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function DELETE(
  request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  try {
    const session = await requireSession(request);
    const { id } = await context.params;
    assertValidUuid(id);

    const db = getDb();
    const [updated] = await db
      .update(conversionJobs)
      .set({ isHidden: true, updatedAt: new Date() })
      .where(
        and(
          eq(conversionJobs.id, id),
          eq(conversionJobs.userId, session.sub),
          eq(conversionJobs.isHidden, false)
        )
      )
      .returning({ id: conversionJobs.id });

    if (!updated) {
      throw new AppError("NOT_FOUND", 404, "History item not found.");
    }

    return NextResponse.json(
      { id: updated.id, deleted: true },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
