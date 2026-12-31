export type Platform = "youtube" | "tiktok" | "instagram_story";

export type OutputFormat = "mp3" | "mp4" | "image";

export type JobStatus =
  | "queued"
  | "processing"
  | "completed"
  | "failed"
  | "cancelled"
  | "expired";

export type PlatformHealthStatus = "operational" | "degraded" | "maintenance";

export const PLATFORM_LABELS: Record<Platform, string> = {
  youtube: "YouTube",
  tiktok: "TikTok",
  instagram_story: "IG Story",
};

export const PLATFORM_EXAMPLES: Record<Platform, string> = {
  youtube: "https://www.youtube.com/watch?v=S69hM2pca6s",
  tiktok: "https://www.tiktok.com/@username/video/7400000000000000000",
  instagram_story: "https://www.instagram.com/stories/username/3400000000000000000/",
};

export interface FormatOption {
  quality: string;
  label: string;
  estSizeBytes: number;
}

export interface MetadataResponse {
  platform: Platform;
  sourceId: string | null;
  title: string;
  author: string | null;
  durationSec: number | null;
  thumbnailUrl: string | null;
  formats: {
    mp3: FormatOption[];
    mp4: FormatOption[];
    image?: FormatOption[];
  };
}

export interface JobCreateRequest {
  url: string;
  platform: Platform;
  outputFormat: OutputFormat;
  quality: string;
  title?: string | null;
  thumbnailUrl?: string | null;
  durationSec?: number | null;
}

export interface JobCreateResponse {
  jobId: string;
  status: JobStatus;
}

export interface JobStatusResponse {
  id: string;
  platform: Platform;
  outputFormat: OutputFormat;
  quality: string;
  title: string | null;
  thumbnailUrl: string | null;
  durationSec: number | null;
  status: JobStatus;
  progressPct: number;
  stage: string;
  fileSizeBytes: number | null;
  downloadUrl: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HistoryItem {
  id: string;
  platform: Platform;
  sourceUrl: string;
  sourceId: string | null;
  title: string | null;
  thumbnailUrl: string | null;
  durationSec: number | null;
  outputFormat: OutputFormat;
  quality: string;
  status: JobStatus;
  fileSizeBytes: number | null;
  createdAt: string;
  expiresAt: string | null;
  canInstantRedownload: boolean;
}

export interface HistoryResponse {
  items: HistoryItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    hasNext: boolean;
  };
}

export type RedownloadResponse =
  | {
      mode: "instant";
      downloadUrl: string;
      expiresAt: string | null;
    }
  | {
      mode: "reconvert";
      jobId: string;
    };

export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  hasGoogle: boolean;
  hasPassword: boolean;
  createdAt: string;
  lastLoginAt: string;
}

export interface AuthSession {
  sub: string;
  email: string;
  role: "user";
  iat?: number;
  exp?: number;
}

export interface PlatformHealthItem {
  platform: Platform;
  isEnabled: boolean;
  status: PlatformHealthStatus;
  statusNote: string | null;
  updatedAt: string;
}

export interface HealthResponse {
  ok: boolean;
  database: "connected" | "unavailable" | "unconfigured";
  worker: "configured" | "unconfigured";
  platforms: PlatformHealthItem[];
  timestamp: string;
}

export interface ChangelogEntryDto {
  id: number;
  version: string;
  title: string;
  summary: string;
  publishedAt: string;
}

export interface WorkerWebhookPayload {
  jobId: string;
  status: "processing" | "completed" | "failed" | "cancelled";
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
