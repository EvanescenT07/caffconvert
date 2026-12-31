import { NextResponse } from "next/server";
import { logger } from "@/lib/logger";

export type ErrorCode =
  | "INVALID_URL"
  | "UNSUPPORTED_OR_PRIVATE"
  | "DURATION_EXCEEDED"
  | "FILE_TOO_LARGE"
  | "RATE_LIMITED"
  | "PLATFORM_DISABLED"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION_ERROR"
  | "CONFLICT"
  | "GMAIL_ONLY"
  | "INVALID_CREDENTIALS"
  | "GOOGLE_ACCOUNT_ONLY"
  | "CONFIG_MISSING"
  | "WORKER_UNAVAILABLE"
  | "INTERNAL_ERROR";

export interface ErrorPayload {
  error: {
    code: ErrorCode;
    message: string;
    details?: Record<string, unknown>;
  };
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    statusCode: number,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

export function toErrorResponse(error: unknown): NextResponse<ErrorPayload> {
  if (isAppError(error)) {
    const headers = new Headers();
    if (
      error.code === "RATE_LIMITED" &&
      error.details &&
      typeof error.details.retryAfterSec === "number" &&
      error.details.retryAfterSec > 0
    ) {
      headers.set("Retry-After", String(Math.ceil(error.details.retryAfterSec)));
    }

    if (error.statusCode >= 500) {
      logger.error(
        "Handled server AppError",
        { code: error.code, statusCode: error.statusCode, details: error.details },
        error
      );
    }

    return NextResponse.json(
      {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details ? { details: error.details } : {}),
        },
      },
      { status: error.statusCode, headers }
    );
  }

  logger.error("Unhandled route error", undefined, error);
  return NextResponse.json(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "Internal server error.",
      },
    },
    { status: 500 }
  );
}
