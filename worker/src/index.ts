import path from "node:path";
import { z } from "zod";
import { getExtractor } from "./extractors";
import { readWorkerLimits } from "./extractors/process-runner";
import type {
  ExtractedMetadata,
  OutputFormat,
  Platform,
} from "./extractors/types";
import { logger } from "./logger";
import {
  removeTempDir,
  sendWebhookUpdate,
  uploadFileToR2,
  type WebhookPayload,
} from "./r2-upload";
import {
  WorkerError,
  assertUrlMatchesPlatform,
  validateSafeMediaUrl,
  verifyIncomingServiceJwt,
} from "./security";

const PORT = Number(process.env.PORT ?? 8080);
const METADATA_TIMEOUT_MS = 45_000;
const PROGRESS_THROTTLE_MS = 1500;
const PROGRESS_MIN_DELTA = 10;
const RESULT_TTL_MS = 30 * 60 * 1000;
const SHUTDOWN_DRAIN_MS = 5000;

const platformSchema = z.enum(["youtube", "tiktok", "instagram_story"]);
const outputFormatSchema = z.enum(["mp3", "mp4", "image"]);

const extractMetadataSchema = z.object({
  url: z.string().url().max(2048),
  platform: platformSchema,
  sourceId: z.string().max(128).nullable().optional(),
});

const createJobSchema = z.object({
  jobId: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[a-zA-Z0-9_-]+$/),
  url: z.string().url().max(2048),
  platform: platformSchema,
  outputFormat: outputFormatSchema,
  quality: z.string().min(1).max(24),
});

interface JobPayload {
  jobId: string;
  url: string;
  platform: Platform;
  outputFormat: OutputFormat;
  quality: string;
}

const activeJobs = new Map<string, AbortController>();
const activeTasks = new Set<Promise<void>>();
let isShuttingDown = false;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
    },
  });
}

function errorResponse(error: unknown): Response {
  if (error instanceof WorkerError) {
    return jsonResponse(
      {
        error: {
          code: error.code,
          message: error.message,
        },
      },
      error.statusCode,
    );
  }

  logger.error("unhandled_request_error", { error });
  return jsonResponse(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "Unexpected worker error.",
      },
    },
    500,
  );
}

async function parseJsonBody(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new WorkerError("BAD_REQUEST", 400, "Invalid JSON request body.");
    }
    throw error;
  }
}

async function deliverWebhookSafely(payload: WebhookPayload): Promise<void> {
  try {
    await sendWebhookUpdate(payload);
  } catch (error) {
    logger.error("webhook_delivery_failed", {
      jobId: payload.jobId,
      status: payload.status,
      error,
    });
  }
}

async function executeJob(job: JobPayload, signal: AbortSignal): Promise<void> {
  const limits = readWorkerLimits();
  const jobDir = path.join(limits.workDir, job.jobId);
  let lastProgressSentAt = 0;
  let lastProgressPct = -1;
  let lastStage = "";

  const reportProgress = (progressPct: number, stage: string): void => {
    const rounded = Math.max(0, Math.min(100, Math.round(progressPct)));
    const now = Date.now();
    const shouldEmit =
      stage !== lastStage ||
      rounded - lastProgressPct >= PROGRESS_MIN_DELTA ||
      now - lastProgressSentAt >= PROGRESS_THROTTLE_MS;

    if (!shouldEmit) {
      return;
    }

    lastProgressSentAt = now;
    lastProgressPct = rounded;
    lastStage = stage;
    void deliverWebhookSafely({
      jobId: job.jobId,
      status: "processing",
      progressPct: rounded,
      stage,
    });
  };

  try {
    await deliverWebhookSafely({
      jobId: job.jobId,
      status: "processing",
      progressPct: 5,
      stage: "starting",
    });

    const extractor = getExtractor(job.platform);
    const result = await extractor.convert(
      {
        jobId: job.jobId,
        url: job.url,
        platform: job.platform,
        outputFormat: job.outputFormat,
        quality: job.quality,
        workDir: jobDir,
        maxDurationSec: limits.maxDurationSec,
        maxFileBytes: limits.maxFileBytes,
      },
      (progress) => {
        const mappedPct =
          progress.stage === "downloading"
            ? 10 + progress.progressPct * 0.65
            : 78;
        reportProgress(mappedPct, progress.stage);
      },
      signal,
    );

    if (signal.aborted) {
      throw new WorkerError("CANCELLED", 499, "Job was cancelled.");
    }

    await deliverWebhookSafely({
      jobId: job.jobId,
      status: "processing",
      progressPct: 85,
      stage: "uploading",
      title: result.title,
      thumbnailUrl: result.thumbnailUrl,
      durationSec: result.durationSec,
    });

    const storageKey = `jobs/${job.jobId}/${result.fileName}`;
    await uploadFileToR2(result.filePath, storageKey, result.contentType);

    const expiresAt = new Date(Date.now() + RESULT_TTL_MS).toISOString();
    await deliverWebhookSafely({
      jobId: job.jobId,
      status: "completed",
      progressPct: 100,
      stage: "completed",
      title: result.title,
      thumbnailUrl: result.thumbnailUrl,
      durationSec: result.durationSec,
      fileSizeBytes: result.fileSizeBytes,
      storageKey,
      expiresAt,
    });

    logger.info("job_completed", {
      jobId: job.jobId,
      platform: job.platform,
      outputFormat: job.outputFormat,
      quality: job.quality,
      fileSizeBytes: result.fileSizeBytes,
      storageKey,
    });
  } catch (error) {
    if (
      signal.aborted ||
      (error instanceof WorkerError && error.code === "CANCELLED")
    ) {
      logger.info("job_cancelled", { jobId: job.jobId });
      await deliverWebhookSafely({
        jobId: job.jobId,
        status: "cancelled",
        progressPct: Math.max(0, lastProgressPct),
        stage: "cancelled",
        errorCode: "CANCELLED",
        errorMessage: "Job was cancelled.",
      });
      return;
    }

    const errorCode =
      error instanceof WorkerError ? error.code : "EXTRACTION_FAILED";
    const errorMessage =
      error instanceof WorkerError
        ? error.message
        : "Job processing failed unexpectedly.";

    logger.error("job_failed", {
      jobId: job.jobId,
      platform: job.platform,
      errorCode,
      error,
    });

    await deliverWebhookSafely({
      jobId: job.jobId,
      status: "failed",
      progressPct: Math.max(0, lastProgressPct),
      stage: "failed",
      errorCode,
      errorMessage,
    });
  } finally {
    activeJobs.delete(job.jobId);
    await removeTempDir(jobDir);
  }
}

interface FormatOptionPayload {
  quality: string;
  label: string;
  estSizeBytes: number;
}

function toMetadataResponse(metadata: ExtractedMetadata) {
  const mp3: FormatOptionPayload[] = [];
  const mp4: FormatOptionPayload[] = [];
  const image: FormatOptionPayload[] = [];

  for (const option of metadata.formats) {
    const entry: FormatOptionPayload = {
      quality: option.quality,
      label: option.label,
      estSizeBytes: option.estimatedBytes ?? 0,
    };
    if (option.outputFormat === "mp3") {
      mp3.push(entry);
    } else if (option.outputFormat === "mp4") {
      mp4.push(entry);
    } else {
      image.push(entry);
    }
  }

  return {
    platform: metadata.platform,
    sourceId: metadata.sourceId || null,
    title: metadata.title,
    author: metadata.author ?? null,
    durationSec: metadata.durationSec ?? null,
    thumbnailUrl: metadata.thumbnailUrl ?? null,
    isBeta: metadata.isBeta,
    formats: image.length > 0 ? { mp3, mp4, image } : { mp3, mp4 },
  };
}

async function handleExtractMetadata(req: Request): Promise<Response> {
  await verifyIncomingServiceJwt(req.headers.get("authorization"));

  const rawBody = await parseJsonBody(req);
  const parsed = extractMetadataSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new WorkerError("BAD_REQUEST", 400, "Invalid metadata request body.", {
      issues: parsed.error.issues,
    });
  }

  const safeUrl = await validateSafeMediaUrl(parsed.data.url);
  assertUrlMatchesPlatform(safeUrl, parsed.data.platform);

  const timeoutSignal = AbortSignal.timeout(METADATA_TIMEOUT_MS);
  const signal = AbortSignal.any([req.signal, timeoutSignal]);
  const extractor = getExtractor(parsed.data.platform);
  const metadata = await extractor.extractMetadata(safeUrl, signal);

  return jsonResponse(toMetadataResponse(metadata), 200);
}

async function handleCreateJob(req: Request): Promise<Response> {
  const claims = await verifyIncomingServiceJwt(
    req.headers.get("authorization"),
  );

  if (isShuttingDown) {
    throw new WorkerError(
      "CONFLICT",
      503,
      "Worker is shutting down and cannot accept new jobs.",
    );
  }

  const rawBody = await parseJsonBody(req);
  const parsed = createJobSchema.safeParse(rawBody);
  if (!parsed.success) {
    throw new WorkerError("BAD_REQUEST", 400, "Invalid job request body.", {
      issues: parsed.error.issues,
    });
  }

  if (claims.jobId !== parsed.data.jobId) {
    throw new WorkerError(
      "UNAUTHORIZED",
      401,
      "Service token jobId does not match request body.",
    );
  }

  if (activeJobs.has(parsed.data.jobId)) {
    throw new WorkerError(
      "CONFLICT",
      409,
      "A job with this ID is already active.",
    );
  }

  const safeUrl = await validateSafeMediaUrl(parsed.data.url);
  assertUrlMatchesPlatform(safeUrl, parsed.data.platform);

  const controller = new AbortController();
  activeJobs.set(parsed.data.jobId, controller);

  const jobTask = executeJob(
    {
      ...parsed.data,
      url: safeUrl,
    },
    controller.signal,
  );
  activeTasks.add(jobTask);
  void jobTask.finally(() => {
    activeTasks.delete(jobTask);
  });

  logger.info("job_accepted", {
    jobId: parsed.data.jobId,
    platform: parsed.data.platform,
    outputFormat: parsed.data.outputFormat,
    quality: parsed.data.quality,
  });

  return jsonResponse({ accepted: true, jobId: parsed.data.jobId }, 202);
}

async function handleCancelJob(
  req: Request,
  encodedJobId: string,
): Promise<Response> {
  const claims = await verifyIncomingServiceJwt(
    req.headers.get("authorization"),
  );

  let jobId: string;
  try {
    jobId = decodeURIComponent(encodedJobId);
  } catch (error) {
    if (error instanceof URIError) {
      throw new WorkerError("BAD_REQUEST", 400, "Invalid job ID encoding.");
    }
    throw error;
  }

  if (claims.jobId !== jobId) {
    throw new WorkerError(
      "UNAUTHORIZED",
      401,
      "Service token jobId does not match cancel target.",
    );
  }

  const controller = activeJobs.get(jobId);
  if (!controller) {
    return jsonResponse(
      { cancelled: false, jobId, error: "Job is not active." },
      404,
    );
  }

  controller.abort();
  logger.info("job_cancel_requested", { jobId });
  return jsonResponse({ cancelled: true, jobId }, 200);
}

async function routeRequest(req: Request): Promise<Response> {
  const { pathname } = new URL(req.url);
  const method = req.method.toUpperCase();

  if (pathname === "/health") {
    if (method !== "GET") {
      throw new WorkerError("METHOD_NOT_ALLOWED", 405, "Method not allowed.");
    }
    return jsonResponse({
      ok: true,
      service: "caffconvert-worker",
      activeJobs: activeJobs.size,
    });
  }

  if (pathname === "/extract-metadata") {
    if (method !== "POST") {
      throw new WorkerError("METHOD_NOT_ALLOWED", 405, "Method not allowed.");
    }
    return handleExtractMetadata(req);
  }

  if (pathname === "/jobs") {
    if (method !== "POST") {
      throw new WorkerError("METHOD_NOT_ALLOWED", 405, "Method not allowed.");
    }
    return handleCreateJob(req);
  }

  const cancelMatch = /^\/jobs\/([^/]+)\/cancel$/.exec(pathname);
  if (cancelMatch) {
    if (method !== "POST") {
      throw new WorkerError("METHOD_NOT_ALLOWED", 405, "Method not allowed.");
    }
    return handleCancelJob(req, cancelMatch[1]);
  }

  throw new WorkerError("NOT_FOUND", 404, "Route not found.");
}

const server = Bun.serve({
  port: PORT,
  idleTimeout: 120,
  async fetch(req: Request): Promise<Response> {
    try {
      return await routeRequest(req);
    } catch (error) {
      return errorResponse(error);
    }
  },
});

logger.info("worker_started", { port: server.port });

async function shutdown(signalName: string): Promise<void> {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  logger.info("worker_shutting_down", {
    signal: signalName,
    activeJobs: activeJobs.size,
  });

  for (const [jobId, controller] of activeJobs.entries()) {
    logger.info("shutdown_aborting_job", { jobId });
    controller.abort();
  }

  server.stop(true);

  const pending = [...activeTasks];
  if (pending.length > 0) {
    await Promise.race([
      Promise.allSettled(pending),
      new Promise<void>((resolve) => {
        setTimeout(resolve, SHUTDOWN_DRAIN_MS);
      }),
    ]);
  }

  logger.info("worker_stopped", { signal: signalName });
  process.exit(0);
}

process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});
process.on("SIGINT", () => {
  void shutdown("SIGINT");
});
