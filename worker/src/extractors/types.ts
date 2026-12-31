export type Platform = "youtube" | "tiktok" | "instagram_story";

export type OutputFormat = "mp3" | "mp4" | "image";

export interface ExtractedFormatOption {
  id: string;
  outputFormat: OutputFormat;
  quality: string;
  label: string;
  estimatedBytes?: number;
  ext: string;
}

export interface ExtractedMetadata {
  url: string;
  platform: Platform;
  sourceId: string;
  title: string;
  author?: string;
  thumbnailUrl?: string;
  durationSec?: number;
  formats: ExtractedFormatOption[];
  isBeta?: boolean;
}

export interface ExtractionProgress {
  progressPct: number;
  stage: string;
}

export interface ExtractionRequest {
  jobId: string;
  url: string;
  platform: Platform;
  outputFormat: OutputFormat;
  quality: string;
  workDir: string;
  maxDurationSec: number;
  maxFileBytes: number;
}

export interface ExtractionResult {
  filePath: string;
  fileName: string;
  contentType: string;
  fileSizeBytes: number;
  title: string;
  thumbnailUrl?: string;
  durationSec?: number;
}

export interface MediaExtractor {
  readonly platform: Platform;
  extractMetadata(url: string, signal: AbortSignal): Promise<ExtractedMetadata>;
  convert(
    request: ExtractionRequest,
    onProgress: (progress: ExtractionProgress) => void,
    signal: AbortSignal,
  ): Promise<ExtractionResult>;
}
