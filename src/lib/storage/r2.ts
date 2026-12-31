import {
  DeleteObjectCommand,
  GetObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";

interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
}

let cachedClient: S3Client | null = null;
let cachedEndpoint = "";

function readR2Config(): R2Config | null {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucketName = process.env.R2_BUCKET_NAME?.trim();

  if (!accountId || !accessKeyId || !secretAccessKey || !bucketName) {
    return null;
  }
  return { accountId, accessKeyId, secretAccessKey, bucketName };
}

export function isR2Configured(): boolean {
  return readR2Config() !== null;
}

function getClient(config: R2Config): S3Client {
  const endpoint = `https://${config.accountId}.r2.cloudflarestorage.com`;
  if (!cachedClient || cachedEndpoint !== endpoint) {
    cachedEndpoint = endpoint;
    cachedClient = new S3Client({
      region: "auto",
      endpoint,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    });
  }
  return cachedClient;
}

function sanitizeDownloadFilename(filename: string): string {
  const cleaned = filename
    .replace(/[\r\n"\\/:*?<>|\u0000-\u001F\u007F]/g, " ")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) {
    return "caffconvert-media";
  }
  return cleaned.slice(0, 120);
}

export async function createPresignedDownloadUrl(
  storageKey: string,
  filename: string,
  expiresInSec = 300
): Promise<string> {
  const config = readR2Config();
  if (!config) {
    throw new AppError("CONFIG_MISSING", 500, "Cloudflare R2 storage is not configured.");
  }

  const safeFilename = sanitizeDownloadFilename(filename);
  const command = new GetObjectCommand({
    Bucket: config.bucketName,
    Key: storageKey,
    ResponseContentDisposition: `attachment; filename="${safeFilename}"`,
  });

  return getSignedUrl(getClient(config), command, { expiresIn: expiresInSec });
}

export async function deleteObjectIfExists(storageKey: string): Promise<boolean> {
  const config = readR2Config();
  if (!config) {
    logger.debug("Skipping R2 delete because storage is not configured", { storageKey });
    return false;
  }

  try {
    await getClient(config).send(
      new DeleteObjectCommand({
        Bucket: config.bucketName,
        Key: storageKey,
      })
    );
    return true;
  } catch (error) {
    if (error instanceof S3ServiceException) {
      logger.warn("Failed to delete R2 object", { storageKey, status: error.$metadata.httpStatusCode }, error);
      return false;
    }
    throw error;
  }
}
