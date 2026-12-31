import { createReadStream } from "node:fs";
import { rm, stat } from "node:fs/promises";
import path from "node:path";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { readWorkerLimits, truncateText } from "./extractors/process-runner";
import { logger } from "./logger";
import { WorkerError, signOutgoingWebhookJwt } from "./security";

export type WebhookJobStatus =
  | "processing"
  | "completed"
  | "failed"
  | "cancelled";

export interface WebhookPayload {
  jobId: string;
  status: WebhookJobStatus;
  progressPct: number;
  stage?: string;
  title?: string;
  thumbnailUrl?: string;
  durationSec?: number;
  fileSizeBytes?: number;
  storageKey?: string;
  errorCode?: string;
  errorMessage?: string;
  expiresAt?: string;
}

const WEBHOOK_MAX_ATTEMPTS = 3;
const WEBHOOK_TIMEOUT_MS = 10_000;
const WEBHOOK_BACKOFF_MS = [500, 1500];
const WEBHOOK_TITLE_MAX_LEN = 500;
const WEBHOOK_ERROR_MESSAGE_MAX_LEN = 1000;

let cachedR2Client: S3Client | undefined;
let cachedR2AccountId: string | undefined;

function getR2Config(): {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
} {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucketName = process.env.R2_BUCKET_NAME?.trim();

  if (!accountId || !accessKeyId || !secretAccessKey || !bucketName) {
    throw new WorkerError(
      "CONFIG_MISSING",
      500,
      "R2 storage environment variables are not fully configured.",
    );
  }

  return { accountId, accessKeyId, secretAccessKey, bucketName };
}

function getR2Client(
  accountId: string,
  accessKeyId: string,
  secretAccessKey: string,
): S3Client {
  if (!cachedR2Client || cachedR2AccountId !== accountId) {
    cachedR2Client = new S3Client({
      region: "auto",
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId,
        secretAccessKey,
      },
    });
    cachedR2AccountId = accountId;
  }
  return cachedR2Client;
}

export async function uploadFileToR2(
  filePath: string,
  storageKey: string,
  contentType: string,
): Promise<void> {
  const { accountId, accessKeyId, secretAccessKey, bucketName } = getR2Config();
  const client = getR2Client(accountId, accessKeyId, secretAccessKey);

  try {
    const fileInfo = await stat(filePath);
    const bodyStream = createReadStream(filePath);

    await client.send(
      new PutObjectCommand({
        Bucket: bucketName,
        Key: storageKey,
        Body: bodyStream,
        ContentType: contentType,
        ContentLength: fileInfo.size,
      }),
    );

    logger.info("r2_upload_completed", {
      storageKey,
      contentType,
      fileSizeBytes: fileInfo.size,
    });
  } catch (error) {
    logger.error("r2_upload_failed", {
      storageKey,
      error,
    });
    throw new WorkerError(
      "UPLOAD_FAILED",
      502,
      "Failed to upload converted file to object storage.",
    );
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function sendWebhookUpdate(
  payload: WebhookPayload,
): Promise<void> {
  const webhookUrl = process.env.WEBHOOK_URL?.trim();
  if (!webhookUrl) {
    throw new WorkerError(
      "CONFIG_MISSING",
      500,
      "WEBHOOK_URL is not configured.",
    );
  }

  let parsedWebhookUrl: URL;
  try {
    parsedWebhookUrl = new URL(webhookUrl);
  } catch (error) {
    if (error instanceof TypeError) {
      throw new WorkerError(
        "CONFIG_MISSING",
        500,
        "WEBHOOK_URL is not a valid URL.",
      );
    }
    throw error;
  }

  const body = JSON.stringify({
    ...payload,
    title:
      payload.title !== undefined
        ? truncateText(payload.title, WEBHOOK_TITLE_MAX_LEN)
        : undefined,
    errorMessage:
      payload.errorMessage !== undefined
        ? truncateText(payload.errorMessage, WEBHOOK_ERROR_MESSAGE_MAX_LEN)
        : undefined,
    progressPct: Math.max(0, Math.min(100, Math.round(payload.progressPct))),
  });

  let lastError: unknown;

  for (let attempt = 1; attempt <= WEBHOOK_MAX_ATTEMPTS; attempt += 1) {
    try {
      const token = await signOutgoingWebhookJwt(payload.jobId);
      const response = await fetch(parsedWebhookUrl.toString(), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body,
        signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
      });

      if (response.ok) {
        return;
      }

      const responseStatus = response.status;
      // Do not retry non-5xx client errors because resending the same payload will fail again.
      if (responseStatus < 500) {
        logger.error("webhook_rejected", {
          jobId: payload.jobId,
          status: payload.status,
          httpStatus: responseStatus,
        });
        throw new WorkerError(
          "WEBHOOK_FAILED",
          502,
          `Webhook endpoint rejected update with HTTP ${responseStatus}.`,
        );
      }

      lastError = new Error(`Webhook returned HTTP ${responseStatus}`);
      logger.warn("webhook_server_error", {
        jobId: payload.jobId,
        attempt,
        httpStatus: responseStatus,
      });
    } catch (error) {
      if (error instanceof WorkerError) {
        throw error;
      }
      lastError = error;
      logger.warn("webhook_attempt_failed", {
        jobId: payload.jobId,
        attempt,
        error,
      });
    }

    if (attempt < WEBHOOK_MAX_ATTEMPTS) {
      await sleep(WEBHOOK_BACKOFF_MS[attempt - 1] ?? 1500);
    }
  }

  logger.error("webhook_exhausted", {
    jobId: payload.jobId,
    status: payload.status,
    error: lastError,
  });
  throw new WorkerError(
    "WEBHOOK_FAILED",
    502,
    "Failed to deliver webhook update after retries.",
  );
}

export async function removeTempDir(dirPath: string): Promise<void> {
  const { workDir } = readWorkerLimits();
  const resolvedRoot = path.resolve(workDir);
  const resolvedTarget = path.resolve(dirPath);

  if (
    resolvedTarget === resolvedRoot ||
    !resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`)
  ) {
    logger.warn("temp_dir_cleanup_skipped", {
      resolvedTarget,
      resolvedRoot,
    });
    return;
  }

  try {
    await rm(resolvedTarget, { recursive: true, force: true });
  } catch (error) {
    logger.warn("temp_dir_cleanup_failed", {
      resolvedTarget,
      error,
    });
  }
}
