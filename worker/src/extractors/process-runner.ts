import { mkdir, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { logger } from "../logger";
import { WorkerError } from "../security";
import type { ExtractionProgress, Platform } from "./types";

const MAX_STDOUT_BYTES = 16 * 1024 * 1024;
const MAX_STDERR_BYTES = 512 * 1024;
const SIGKILL_GRACE_MS = 3000;
const DOWNLOAD_PROGRESS_PATTERN = /\[download\]\s+(\d{1,3}(?:\.\d+)?)%/;

export interface RunProcessOptions {
  command: string[];
  signal: AbortSignal;
  cwd?: string;
  timeoutMs?: number;
  onProgress?: (progress: ExtractionProgress) => void;
}

export interface ProcessResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface WorkerLimits {
  maxDurationSec: number;
  maxFileBytes: number;
  workDir: string;
}

export interface YtDlpFormatEntry {
  format_id?: string;
  format_note?: string;
  ext?: string;
  height?: number | null;
  vcodec?: string | null;
  acodec?: string | null;
  filesize?: number | null;
  filesize_approx?: number | null;
}

export interface YtDlpInfoJson {
  id?: string;
  title?: string;
  uploader?: string;
  channel?: string;
  thumbnail?: string;
  duration?: number | null;
  ext?: string;
  vcodec?: string | null;
  acodec?: string | null;
  filesize?: number | null;
  filesize_approx?: number | null;
  formats?: YtDlpFormatEntry[];
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return parsed;
}

export function readWorkerLimits(): WorkerLimits {
  return {
    maxDurationSec: parsePositiveInt(process.env.MAX_DURATION_SEC, 7200),
    maxFileBytes: parsePositiveInt(process.env.MAX_FILE_BYTES, 524_288_000),
    workDir: path.resolve(process.env.WORK_DIR ?? "/tmp/caffconvert"),
  };
}

function detectStageAndProgress(
  line: string,
  onProgress?: (progress: ExtractionProgress) => void,
): void {
  if (!onProgress) {
    return;
  }

  const downloadMatch = DOWNLOAD_PROGRESS_PATTERN.exec(line);
  if (downloadMatch) {
    const pct = Number.parseFloat(downloadMatch[1]);
    if (Number.isFinite(pct)) {
      const clamped = Math.max(0, Math.min(100, pct));
      onProgress({ progressPct: clamped, stage: "downloading" });
    }
    return;
  }

  if (line.includes("[ExtractAudio]") || line.includes("[ffmpeg]")) {
    onProgress({ progressPct: 100, stage: "converting" });
  } else if (line.includes("[Merger]")) {
    onProgress({ progressPct: 100, stage: "merging" });
  }
}

async function consumeStream(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  onLine?: (line: string) => void,
): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let captured = "";
  let remainder = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      const chunk = decoder.decode(value, { stream: true });
      if (captured.length < maxBytes) {
        const remaining = maxBytes - captured.length;
        captured += chunk.length <= remaining ? chunk : chunk.slice(0, remaining);
      }

      if (onLine) {
        const combined = remainder + chunk;
        const lines = combined.split(/[\r\n]+/);
        remainder = lines.pop() ?? "";
        for (const line of lines) {
          if (line.length > 0) {
            onLine(line);
          }
        }
      }
    }

    const tail = decoder.decode();
    if (tail.length > 0 && captured.length < maxBytes) {
      captured += tail.slice(0, maxBytes - captured.length);
    }
    if (onLine) {
      const lastLine = remainder + tail;
      if (lastLine.trim().length > 0) {
        onLine(lastLine);
      }
    }
  } finally {
    reader.releaseLock();
  }

  return captured;
}

export async function runProcess(
  options: RunProcessOptions,
): Promise<ProcessResult> {
  const { command, signal, cwd, timeoutMs, onProgress } = options;
  if (command.length === 0) {
    throw new WorkerError(
      "INTERNAL_ERROR",
      500,
      "Process command array cannot be empty.",
    );
  }

  if (signal.aborted) {
    throw new WorkerError("CANCELLED", 499, "Job was cancelled.");
  }

  const proc = Bun.spawn([...command], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
  });

  let timedOut = false;
  let forceKillTimer: ReturnType<typeof setTimeout> | undefined;
  let timeoutTimer: ReturnType<typeof setTimeout> | undefined;

  const terminateChild = (): void => {
    try {
      proc.kill("SIGTERM");
    } catch {
      return;
    }
    if (!forceKillTimer) {
      forceKillTimer = setTimeout(() => {
        try {
          proc.kill("SIGKILL");
        } catch {
          // Process may have exited between SIGTERM and the fallback timer.
        }
      }, SIGKILL_GRACE_MS);
    }
  };

  const onAbort = (): void => {
    terminateChild();
  };

  signal.addEventListener("abort", onAbort, { once: true });
  if (timeoutMs && timeoutMs > 0) {
    timeoutTimer = setTimeout(() => {
      timedOut = true;
      terminateChild();
    }, timeoutMs);
  }

  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      consumeStream(proc.stdout, MAX_STDOUT_BYTES, (line) => {
        detectStageAndProgress(line, onProgress);
      }),
      consumeStream(proc.stderr, MAX_STDERR_BYTES, (line) => {
        detectStageAndProgress(line, onProgress);
      }),
      proc.exited,
    ]);

    if (signal.aborted) {
      throw new WorkerError("CANCELLED", 499, "Job was cancelled.");
    }
    if (timedOut) {
      throw new WorkerError(
        "EXTRACTION_FAILED",
        504,
        "Media extractor timed out.",
      );
    }

    return { stdout, stderr, exitCode };
  } finally {
    signal.removeEventListener("abort", onAbort);
    if (timeoutTimer) {
      clearTimeout(timeoutTimer);
    }
    if (forceKillTimer) {
      clearTimeout(forceKillTimer);
    }
  }
}

export async function fetchYtDlpMetadataJson(
  url: string,
  platform: Platform,
  signal: AbortSignal,
  timeoutMs = 45_000,
): Promise<YtDlpInfoJson> {
  const result = await runProcess({
    command: [
      "yt-dlp",
      "--dump-single-json",
      "--no-playlist",
      "--no-warnings",
      "--socket-timeout",
      "15",
      "--",
      url,
    ],
    signal,
    timeoutMs,
  });

  if (result.exitCode !== 0) {
    throw mapYtDlpError(result.stderr, platform);
  }

  return parseYtDlpJson(result.stdout, platform);
}

export function parseYtDlpJson(
  stdout: string,
  platform: Platform,
): YtDlpInfoJson {
  const trimmed = stdout.trim();
  if (trimmed.length === 0) {
    throw new WorkerError(
      "EXTRACTION_FAILED",
      502,
      `Extractor returned empty metadata for ${platform}.`,
    );
  }

  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed !== "object" || parsed === null) {
      throw new WorkerError(
        "EXTRACTION_FAILED",
        502,
        "Extractor returned invalid metadata payload.",
      );
    }
    return parsed as YtDlpInfoJson;
  } catch (error) {
    if (error instanceof WorkerError) {
      throw error;
    }
    if (error instanceof SyntaxError) {
      throw new WorkerError(
        "EXTRACTION_FAILED",
        502,
        "Failed to parse extractor JSON metadata.",
      );
    }
    throw error;
  }
}

export function mapYtDlpError(stderr: string, platform: Platform): WorkerError {
  const lower = stderr.toLowerCase();

  const isPrivateOrUnsupported =
    lower.includes("private") ||
    lower.includes("login required") ||
    lower.includes("sign in to confirm") ||
    lower.includes("cookies") ||
    lower.includes("story is no longer available") ||
    lower.includes("not available") ||
    lower.includes("expired") ||
    lower.includes("age-restricted") ||
    lower.includes("geo-restricted") ||
    lower.includes("unsupported url") ||
    lower.includes("requested format is not available") ||
    lower.includes("video unavailable");

  if (lower.includes("file is larger than max-filesize")) {
    return new WorkerError(
      "FILE_TOO_LARGE",
      422,
      "Media file exceeds the maximum allowed size limit.",
    );
  }

  if (isPrivateOrUnsupported) {
    return new WorkerError(
      "UNSUPPORTED_OR_PRIVATE",
      422,
      platform === "instagram_story"
        ? "Instagram Story is private, expired, or requires authentication."
        : "Media is private, unavailable, or unsupported.",
    );
  }

  logger.warn("yt_dlp_failed", {
    platform,
    stderrTail: stderr.slice(-400),
  });

  return new WorkerError(
    "EXTRACTION_FAILED",
    502,
    "Failed to process media with yt-dlp.",
  );
}

export function assertDurationWithinLimit(
  durationSec: number | undefined,
  maxDurationSec: number,
): void {
  if (durationSec !== undefined && durationSec > maxDurationSec) {
    throw new WorkerError(
      "DURATION_EXCEEDED",
      422,
      `Media duration exceeds the ${maxDurationSec}s limit.`,
      { durationSec, maxDurationSec },
    );
  }
}

export async function assertOutputFileSize(
  filePath: string,
  maxFileBytes: number,
): Promise<number> {
  const fileStat = await stat(filePath);
  if (fileStat.size <= 0) {
    throw new WorkerError(
      "EXTRACTION_FAILED",
      502,
      "Converted output file is empty.",
    );
  }
  if (fileStat.size > maxFileBytes) {
    throw new WorkerError(
      "FILE_TOO_LARGE",
      422,
      `Converted file exceeds the ${maxFileBytes} byte limit.`,
      { fileSizeBytes: fileStat.size, maxFileBytes },
    );
  }
  return fileStat.size;
}

export function sanitizeOutputBaseName(title: string, fallback: string): string {
  const normalized = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._ -]+/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 80);

  return normalized.length > 0 ? normalized : fallback;
}

export function resolveSafeThumbnailUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return undefined;
  }
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" ? parsed.toString() : undefined;
  } catch (error) {
    if (error instanceof TypeError) {
      return undefined;
    }
    throw error;
  }
}

export function extractSourceId(info: YtDlpInfoJson, fallbackUrl: string): string {
  if (typeof info.id === "string" && info.id.trim().length > 0) {
    return info.id.trim();
  }
  return Buffer.from(fallbackUrl).toString("base64url").slice(0, 24);
}

export async function ensureWorkDir(dirPath: string): Promise<void> {
  await mkdir(dirPath, { recursive: true });
}

export async function findOutputFile(
  dirPath: string,
  prefix: string,
  preferredExts: readonly string[],
): Promise<string> {
  const entries = await readdir(dirPath);
  const ignoredSuffixes = [".part", ".ytdl", ".temp", ".tmp"];
  const candidates = entries.filter((name) => {
    if (!name.startsWith(`${prefix}.`)) {
      return false;
    }
    const lower = name.toLowerCase();
    return !ignoredSuffixes.some((suffix) => lower.endsWith(suffix));
  });

  if (candidates.length === 0) {
    throw new WorkerError(
      "EXTRACTION_FAILED",
      502,
      "Expected converted output file was not produced.",
    );
  }

  for (const ext of preferredExts) {
    const match = candidates.find((name) =>
      name.toLowerCase().endsWith(`.${ext.toLowerCase()}`),
    );
    if (match) {
      return path.join(dirPath, match);
    }
  }

  return path.join(dirPath, candidates[0]);
}

export function truncateText(value: string, maxLen: number): string {
  if (value.length <= maxLen) {
    return value;
  }
  let sliced = value.slice(0, maxLen);
  // Drop an unpaired trailing high surrogate so JSON payloads remain valid UTF-16.
  const lastCodeUnit = sliced.charCodeAt(sliced.length - 1);
  if (lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff) {
    sliced = sliced.slice(0, -1);
  }
  return sliced.trimEnd();
}

export function normalizeTitle(
  raw: string | undefined,
  fallback: string,
  maxLen = 500,
): string {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return fallback;
  }
  return truncateText(trimmed, maxLen) || fallback;
}

export function normalizeDurationSec(raw: unknown): number | undefined {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) {
    return undefined;
  }
  return Math.round(raw);
}
