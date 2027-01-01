import { randomUUID } from "node:crypto";
import { AppError, type ErrorCode } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { signWorkerServiceToken } from "@/lib/security/jwt";
import type { MetadataResponse, OutputFormat, Platform } from "@/lib/types/domain";

const METADATA_TIMEOUT_MS = 45_000;
const DISPATCH_TIMEOUT_MS = 285_000;
const CANCEL_TIMEOUT_MS = 10_000;

const FORWARDED_WORKER_ERROR_CODES = new Set<ErrorCode>([
  "INVALID_URL",
  "UNSUPPORTED_OR_PRIVATE",
  "DURATION_EXCEEDED",
  "FILE_TOO_LARGE",
  "RATE_LIMITED",
  "PLATFORM_DISABLED",
  "VALIDATION_ERROR",
]);

export interface DispatchWorkerJobPayload {
  jobId: string;
  url: string;
  platform: Platform;
  outputFormat: OutputFormat;
  quality: string;
}

export function isWorkerConfigured(): boolean {
  const baseUrl = process.env.WORKER_BASE_URL?.trim();
  const secret = process.env.WORKER_JWT_SECRET?.trim();
  return Boolean(baseUrl && secret);
}

function getWorkerBaseUrl(): string {
  const raw = process.env.WORKER_BASE_URL?.trim();
  if (!raw) {
    throw new AppError("WORKER_UNAVAILABLE", 503, "Media worker URL is not configured.");
  }

  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new AppError("CONFIG_MISSING", 500, "WORKER_BASE_URL must use HTTP or HTTPS.");
    }
    return raw.replace(/\/+$/, "");
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError("CONFIG_MISSING", 500, "WORKER_BASE_URL is invalid.");
  }
}

async function parseWorkerError(response: Response): Promise<AppError> {
  let rawText = "";
  let codeCandidate: unknown;
  let messageCandidate: unknown;

  try {
    rawText = await response.text();
    const body = JSON.parse(rawText) as {
      error?: { code?: string; message?: string };
      code?: string;
      message?: string;
    };
    codeCandidate = body.error?.code ?? body.code;
    messageCandidate = body.error?.message ?? body.message;
    if (
      typeof codeCandidate === "string" &&
      FORWARDED_WORKER_ERROR_CODES.has(codeCandidate as ErrorCode)
    ) {
      return new AppError(
        codeCandidate as ErrorCode,
        response.status >= 400 && response.status < 600 ? response.status : 422,
        typeof messageCandidate === "string" ? messageCandidate : "Media worker rejected the request."
      );
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      logger.warn("Failed parsing worker error body", { status: response.status }, error);
    }
  }

  logger.warn("Worker returned non-OK response", {
    status: response.status,
    workerCode: typeof codeCandidate === "string" ? codeCandidate : null,
    workerMessage: typeof messageCandidate === "string" ? messageCandidate.slice(0, 300) : null,
    bodyPreview: rawText.slice(0, 300),
  });

  return new AppError("WORKER_UNAVAILABLE", 503, "Media worker failed to process the request.");
}

function isNetworkOrTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return error instanceof TypeError || error.name === "TimeoutError" || error.name === "AbortError";
}

export async function requestWorkerMetadata(
  url: string,
  platform: Platform,
  sourceId: string | null
): Promise<MetadataResponse> {
  const baseUrl = getWorkerBaseUrl();
  const token = await signWorkerServiceToken(`meta-${randomUUID()}`);

  try {
    const response = await fetch(`${baseUrl}/extract-metadata`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ url, platform, sourceId }),
      signal: AbortSignal.timeout(METADATA_TIMEOUT_MS),
      cache: "no-store",
    });

    if (!response.ok) {
      throw await parseWorkerError(response);
    }

    return (await response.json()) as MetadataResponse;
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    if (isNetworkOrTimeoutError(error)) {
      logger.warn("Worker metadata request failed", { platform }, error);
      throw new AppError("WORKER_UNAVAILABLE", 503, "Media worker is unreachable.");
    }
    throw error;
  }
}

export async function dispatchWorkerJob(payload: DispatchWorkerJobPayload): Promise<void> {
  const baseUrl = getWorkerBaseUrl();
  const token = await signWorkerServiceToken(payload.jobId);

  try {
    const response = await fetch(`${baseUrl}/jobs`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(DISPATCH_TIMEOUT_MS),
      cache: "no-store",
    });

    if (!response.ok) {
      throw await parseWorkerError(response);
    }
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    if (isNetworkOrTimeoutError(error)) {
      logger.warn("Worker job dispatch failed", { jobId: payload.jobId }, error);
      throw new AppError("WORKER_UNAVAILABLE", 503, "Media worker is unreachable.");
    }
    throw error;
  }
}

export async function requestWorkerCancel(jobId: string): Promise<boolean> {
  if (!isWorkerConfigured()) {
    return false;
  }

  const baseUrl = getWorkerBaseUrl();
  const token = await signWorkerServiceToken(jobId);

  try {
    const response = await fetch(`${baseUrl}/jobs/${encodeURIComponent(jobId)}/cancel`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      signal: AbortSignal.timeout(CANCEL_TIMEOUT_MS),
      cache: "no-store",
    });

    if (response.status === 404) {
      return false;
    }
    if (!response.ok) {
      logger.warn("Worker cancel request returned non-OK status", {
        jobId,
        status: response.status,
      });
      return false;
    }
    return true;
  } catch (error) {
    if (isNetworkOrTimeoutError(error)) {
      logger.warn("Worker cancel request failed", { jobId }, error);
      return false;
    }
    throw error;
  }
}
