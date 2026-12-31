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

const IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "webp"] as const;

const IMAGE_CONTENT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

function isImageStory(info: YtDlpInfoJson): boolean {
  const ext = info.ext?.toLowerCase() ?? "";
  if (IMAGE_EXTENSIONS.some((item) => item === ext)) {
    return true;
  }
  const hasVideoStream =
    (typeof info.vcodec === "string" && info.vcodec !== "none") ||
    (info.formats ?? []).some(
      (format) => typeof format.vcodec === "string" && format.vcodec !== "none",
    );
  return !hasVideoStream;
}

function buildFormatOptions(info: YtDlpInfoJson): ExtractedFormatOption[] {
  if (isImageStory(info)) {
    return [
      {
        id: "image-original",
        outputFormat: "image",
        quality: "original",
        label: "Image (Original)",
        ext: "jpg",
      },
    ];
  }

  return [
    {
      id: "mp4-original",
      outputFormat: "mp4",
      quality: "original",
      label: "MP4 (Original)",
      ext: "mp4",
    },
    {
      id: "image-frame",
      outputFormat: "image",
      quality: "original",
      label: "Image Frame (JPG)",
      ext: "jpg",
    },
  ];
}

function resolveImageMime(filePath: string): { ext: string; contentType: string } {
  const ext = path.extname(filePath).replace(/^\./, "").toLowerCase();
  return {
    ext: IMAGE_CONTENT_TYPES[ext] ? ext : "jpg",
    contentType: IMAGE_CONTENT_TYPES[ext] ?? "image/jpeg",
  };
}

export const instagramStoryExtractor: MediaExtractor = {
  platform: "instagram_story",

  async extractMetadata(
    url: string,
    signal: AbortSignal,
  ): Promise<ExtractedMetadata> {
    const limits = readWorkerLimits();
    const info = await fetchYtDlpMetadataJson(url, "instagram_story", signal);
    const durationSec = normalizeDurationSec(info.duration);
    assertDurationWithinLimit(durationSec, limits.maxDurationSec);

    return {
      url,
      platform: "instagram_story",
      sourceId: extractSourceId(info, url),
      title: normalizeTitle(info.title, "Instagram Story"),
      author: info.uploader?.trim() || undefined,
      thumbnailUrl: resolveSafeThumbnailUrl(info.thumbnail),
      durationSec,
      formats: buildFormatOptions(info),
      isBeta: true,
    };
  },

  async convert(
    request: ExtractionRequest,
    onProgress: (progress: ExtractionProgress) => void,
    signal: AbortSignal,
  ): Promise<ExtractionResult> {
    if (request.outputFormat !== "mp4" && request.outputFormat !== "image") {
      throw new WorkerError(
        "BAD_REQUEST",
        400,
        `Unsupported output format '${request.outputFormat}' for Instagram Story.`,
      );
    }

    await ensureWorkDir(request.workDir);
    const info = await fetchYtDlpMetadataJson(
      request.url,
      "instagram_story",
      signal,
    );
    const durationSec = normalizeDurationSec(info.duration);
    assertDurationWithinLimit(durationSec, request.maxDurationSec);

    const title = normalizeTitle(info.title, "Instagram Story");
    const thumbnailUrl = resolveSafeThumbnailUrl(info.thumbnail);
    const baseName = sanitizeOutputBaseName(title, `ig-story-${request.jobId}`);
    const outputPrefix = "output";
    const outputTemplate = path.join(request.workDir, `${outputPrefix}.%(ext)s`);

    if (request.outputFormat === "mp4") {
      if (isImageStory(info)) {
        throw new WorkerError(
          "UNSUPPORTED_OR_PRIVATE",
          422,
          "Selected Instagram Story is an image, not a video.",
        );
      }

      const runResult = await runProcess({
        command: [
          "yt-dlp",
          "--no-playlist",
          "--no-warnings",
          "--newline",
          "--socket-timeout",
          "20",
          "--max-filesize",
          String(request.maxFileBytes),
          "-f",
          "best[ext=mp4]/best",
          "--merge-output-format",
          "mp4",
          "-o",
          outputTemplate,
          "--",
          request.url,
        ],
        signal,
        cwd: request.workDir,
        onProgress,
      });

      if (runResult.exitCode !== 0) {
        throw mapYtDlpError(runResult.stderr, "instagram_story");
      }

      const filePath = await findOutputFile(request.workDir, outputPrefix, [
        "mp4",
      ]);
      const fileSizeBytes = await assertOutputFileSize(
        filePath,
        request.maxFileBytes,
      );

      return {
        filePath,
        fileName: `${baseName}.mp4`,
        contentType: "video/mp4",
        fileSizeBytes,
        title,
        thumbnailUrl,
        durationSec,
      };
    }

    const downloadResult = await runProcess({
      command: [
        "yt-dlp",
        "--no-playlist",
        "--no-warnings",
        "--newline",
        "--socket-timeout",
        "20",
        "--max-filesize",
        String(request.maxFileBytes),
        "-f",
        "best",
        "-o",
        outputTemplate,
        "--",
        request.url,
      ],
      signal,
      cwd: request.workDir,
      onProgress,
    });

    if (downloadResult.exitCode !== 0) {
      throw mapYtDlpError(downloadResult.stderr, "instagram_story");
    }

    const downloadedPath = await findOutputFile(
      request.workDir,
      outputPrefix,
      [...IMAGE_EXTENSIONS, "mp4"],
    );

    const downloadedExt = path
      .extname(downloadedPath)
      .replace(/^\./, "")
      .toLowerCase();

    if (IMAGE_EXTENSIONS.some((item) => item === downloadedExt)) {
      const fileSizeBytes = await assertOutputFileSize(
        downloadedPath,
        request.maxFileBytes,
      );
      const { ext, contentType } = resolveImageMime(downloadedPath);
      return {
        filePath: downloadedPath,
        fileName: `${baseName}.${ext}`,
        contentType,
        fileSizeBytes,
        title,
        thumbnailUrl,
        durationSec,
      };
    }

    // Video story requested as image: extract the first frame as JPEG.
    const framePath = path.join(request.workDir, "frame.jpg");
    onProgress({ progressPct: 95, stage: "converting" });
    const frameResult = await runProcess({
      command: [
        "ffmpeg",
        "-y",
        "-i",
        downloadedPath,
        "-frames:v",
        "1",
        "-q:v",
        "2",
        framePath,
      ],
      signal,
      cwd: request.workDir,
    });

    if (frameResult.exitCode !== 0) {
      throw new WorkerError(
        "EXTRACTION_FAILED",
        502,
        "Failed to extract image frame from Instagram Story video.",
      );
    }

    const fileSizeBytes = await assertOutputFileSize(
      framePath,
      request.maxFileBytes,
    );

    return {
      filePath: framePath,
      fileName: `${baseName}.jpg`,
      contentType: "image/jpeg",
      fileSizeBytes,
      title,
      thumbnailUrl,
      durationSec,
    };
  },
};
