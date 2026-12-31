import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";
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
    const updated = await db.conversionJob.updateMany({
      where: {
        id,
        userId: session.sub,
        isHidden: false,
      },
      data: { isHidden: true },
    });

    if (updated.count === 0) {
      throw new AppError("NOT_FOUND", 404, "History item not found.");
    }

    return NextResponse.json(
      { id, deleted: true },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
