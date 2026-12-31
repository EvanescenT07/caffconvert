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
  "320k": { ytDlpQuality: "320K", kbps: 320 },
};

const MP4_HEIGHTS: Record<string, number> = {
  "360p": 360,
  "720p": 720,
  "1080p": 1080,
};

function estimateAudioBytes(
  durationSec: number | undefined,
  kbps: number,
): number | undefined {
  if (durationSec === undefined || durationSec <= 0) {
    return undefined;
  }
  return Math.round((durationSec * kbps * 1000) / 8);
}

function detectMaxAvailableHeight(info: YtDlpInfoJson): number | undefined {
  let maxHeight = 0;
  for (const format of info.formats ?? []) {
    if (
      typeof format.height === "number" &&
      format.vcodec &&
      format.vcodec !== "none" &&
      format.height > maxHeight
    ) {
      maxHeight = format.height;
    }
  }
  return maxHeight > 0 ? maxHeight : undefined;
}

function buildFormatOptions(info: YtDlpInfoJson): ExtractedFormatOption[] {
  const durationSec = normalizeDurationSec(info.duration);
  const maxHeight = detectMaxAvailableHeight(info);

  const options: ExtractedFormatOption[] = [
    {
      id: "mp3-128k",
      outputFormat: "mp3",
      quality: "128k",
      label: "MP3 128 kbps",
      estimatedBytes: estimateAudioBytes(durationSec, 128),
      ext: "mp3",
    },
    {
      id: "mp3-192k",
      outputFormat: "mp3",
      quality: "192k",
      label: "MP3 192 kbps",
      estimatedBytes: estimateAudioBytes(durationSec, 192),
      ext: "mp3",
    },
    {
      id: "mp3-320k",
      outputFormat: "mp3",
      quality: "320k",
      label: "MP3 320 kbps",
      estimatedBytes: estimateAudioBytes(durationSec, 320),
      ext: "mp3",
    },
  ];

  for (const [quality, height] of Object.entries(MP4_HEIGHTS)) {
    if (maxHeight === undefined || maxHeight >= height || height === 360) {
      options.push({
        id: `mp4-${quality}`,
        outputFormat: "mp4",
        quality,
        label: `MP4 ${quality}`,
        ext: "mp4",
      });
    }
  }

  return options;
}

export const youtubeExtractor: MediaExtractor = {
  platform: "youtube",

  async extractMetadata(
    url: string,
    signal: AbortSignal,
  ): Promise<ExtractedMetadata> {
    const limits = readWorkerLimits();
    const info = await fetchYtDlpMetadataJson(url, "youtube", signal);
    const durationSec = normalizeDurationSec(info.duration);
    assertDurationWithinLimit(durationSec, limits.maxDurationSec);

    return {
      url,
      platform: "youtube",
      sourceId: extractSourceId(info, url),
      title: normalizeTitle(info.title, "YouTube Media"),
      author: info.channel?.trim() || info.uploader?.trim() || undefined,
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
        `Unsupported output format '${request.outputFormat}' for YouTube.`,
      );
    }

    await ensureWorkDir(request.workDir);
    const info = await fetchYtDlpMetadataJson(request.url, "youtube", signal);
    const durationSec = normalizeDurationSec(info.duration);
    assertDurationWithinLimit(durationSec, request.maxDurationSec);

    const title = normalizeTitle(info.title, "YouTube Media");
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
          `Unsupported MP3 quality '${request.quality}' for YouTube.`,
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
      const maxHeight = MP4_HEIGHTS[request.quality];
      if (!maxHeight) {
        throw new WorkerError(
          "BAD_REQUEST",
          400,
          `Unsupported MP4 quality '${request.quality}' for YouTube.`,
        );
      }
      expectedExt = "mp4";
      contentType = "video/mp4";
      const selector = `bestvideo[height<=${maxHeight}][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=${maxHeight}]+bestaudio/best[height<=${maxHeight}][ext=mp4]/best[height<=${maxHeight}]`;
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
      throw mapYtDlpError(runResult.stderr, "youtube");
    }

    const filePath = await findOutputFile(request.workDir, outputPrefix, [
      expectedExt,
    ]);
    const fileSizeBytes = await assertOutputFileSize(
      filePath,
      request.maxFileBytes,
    );
    const baseName = sanitizeOutputBaseName(title, `youtube-${request.jobId}`);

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
