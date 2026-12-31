import path from "node:path";
import { WorkerError } from "../security";
import {
  assertDurationWithinLimit,
  assertOutputFileSize,
  ensureWorkDir,
  extractSourceId,
  fetchYtDlpMetadataJson,
  findOutputFile,
  mapYtDlpError,
  normalizeDurationSec,
  normalizeTitle,
  readWorkerLimits,
  resolveSafeThumbnailUrl,
  runProcess,
  sanitizeOutputBaseName,
  type YtDlpInfoJson,
} from "./process-runner";
import type {
  ExtractedFormatOption,
  ExtractedMetadata,
  ExtractionProgress,
  ExtractionRequest,
  ExtractionResult,
  MediaExtractor,
} from "./types";

const MP3_BITRATES: Record<string, { ytDlpQuality: string; kbps: number }> = {
  "128k": { ytDlpQuality: "128K", kbps: 128 },
  "192k": { ytDlpQuality: "192K", kbps: 192 },
};

// Prefer non-watermarked TikTok streams before falling back to generic MP4.
const TIKTOK_VIDEO_SELECTORS: Record<string, string> = {
  sd: "best[ext=mp4][height<=576][format_id!*=watermark]/worst[ext=mp4][format_id!*=watermark]/best[ext=mp4][format_id!*=watermark]/best[ext=mp4]/best",
  hd: "best[ext=mp4][format_id!*=watermark]/bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best",
};

function buildFormatOptions(info: YtDlpInfoJson): ExtractedFormatOption[] {
  const durationSec = normalizeDurationSec(info.duration);
  const audioSize = (kbps: number): number | undefined =>
    durationSec !== undefined && durationSec > 0
      ? Math.round((durationSec * kbps * 1000) / 8)
      : undefined;

  return [
    {
      id: "mp3-128k",
      outputFormat: "mp3",
      quality: "128k",
      label: "MP3 128 kbps",
      estimatedBytes: audioSize(128),
      ext: "mp3",
    },
    {
      id: "mp3-192k",
      outputFormat: "mp3",
      quality: "192k",
      label: "MP3 192 kbps",
      estimatedBytes: audioSize(192),
      ext: "mp3",
    },
    {
      id: "mp4-sd",
      outputFormat: "mp4",
      quality: "sd",
      label: "MP4 SD (No Watermark)",
      ext: "mp4",
    },
    {
      id: "mp4-hd",
      outputFormat: "mp4",
      quality: "hd",
      label: "MP4 HD (No Watermark)",
      ext: "mp4",
    },
  ];
}

export const tiktokExtractor: MediaExtractor = {
  platform: "tiktok",

  async extractMetadata(
    url: string,
    signal: AbortSignal,
  ): Promise<ExtractedMetadata> {
    const limits = readWorkerLimits();
    const info = await fetchYtDlpMetadataJson(url, "tiktok", signal);
    const durationSec = normalizeDurationSec(info.duration);
    assertDurationWithinLimit(durationSec, limits.maxDurationSec);

    return {
      url,
      platform: "tiktok",
      sourceId: extractSourceId(info, url),
      title: normalizeTitle(info.title, "TikTok Video"),
      author: info.uploader?.trim() || undefined,
      thumbnailUrl: resolveSafeThumbnailUrl(info.thumbnail),
      durationSec,
      formats: buildFormatOptions(info),
    };
  },

  async convert(
    request: ExtractionRequest,
    onProgress: (progress: ExtractionProgress) => void,
    signal: AbortSignal,
  ): Promise<ExtractionResult> {
    if (request.outputFormat !== "mp3" && request.outputFormat !== "mp4") {
      throw new WorkerError(
        "BAD_REQUEST",
        400,
        `Unsupported output format '${request.outputFormat}' for TikTok.`,
      );
    }

    await ensureWorkDir(request.workDir);
    const info = await fetchYtDlpMetadataJson(request.url, "tiktok", signal);
    const durationSec = normalizeDurationSec(info.duration);
    assertDurationWithinLimit(durationSec, request.maxDurationSec);

    const title = normalizeTitle(info.title, "TikTok Video");
    const thumbnailUrl = resolveSafeThumbnailUrl(info.thumbnail);
    const outputPrefix = "output";
    const outputTemplate = path.join(request.workDir, `${outputPrefix}.%(ext)s`);

    let args: string[];
    let expectedExt: string;
    let contentType: string;

    if (request.outputFormat === "mp3") {
      const bitrate = MP3_BITRATES[request.quality];
      if (!bitrate) {
        throw new WorkerError(
          "BAD_REQUEST",
          400,
          `Unsupported MP3 quality '${request.quality}' for TikTok.`,
        );
      }
      expectedExt = "mp3";
      contentType = "audio/mpeg";
      args = [
        "yt-dlp",
        "--no-playlist",
        "--no-warnings",
        "--newline",
        "--socket-timeout",
        "20",
        "--max-filesize",
        String(request.maxFileBytes),
        "-x",
        "--audio-format",
        "mp3",
        "--audio-quality",
        bitrate.ytDlpQuality,
        "-o",
        outputTemplate,
        "--",
        request.url,
      ];
    } else {
      const selector = TIKTOK_VIDEO_SELECTORS[request.quality];
      if (!selector) {
        throw new WorkerError(
          "BAD_REQUEST",
          400,
          `Unsupported MP4 quality '${request.quality}' for TikTok.`,
        );
      }
      expectedExt = "mp4";
      contentType = "video/mp4";
      args = [
        "yt-dlp",
        "--no-playlist",
        "--no-warnings",
        "--newline",
        "--socket-timeout",
        "20",
        "--max-filesize",
        String(request.maxFileBytes),
        "-f",
        selector,
        "--merge-output-format",
        "mp4",
        "-o",
        outputTemplate,
        "--",
        request.url,
      ];
    }

    const runResult = await runProcess({
      command: args,
      signal,
      cwd: request.workDir,
      onProgress,
    });

    if (runResult.exitCode !== 0) {
      throw mapYtDlpError(runResult.stderr, "tiktok");
    }

    const filePath = await findOutputFile(request.workDir, outputPrefix, [
      expectedExt,
    ]);
    const fileSizeBytes = await assertOutputFileSize(
      filePath,
      request.maxFileBytes,
    );
    const baseName = sanitizeOutputBaseName(title, `tiktok-${request.jobId}`);

    return {
      filePath,
      fileName: `${baseName}.${expectedExt}`,
      contentType,
      fileSizeBytes,
      title,
      thumbnailUrl,
      durationSec,
    };
  },
};
