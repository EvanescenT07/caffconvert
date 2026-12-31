import { isIP } from "node:net";
import { AppError } from "@/lib/errors";
import type { Platform } from "@/lib/types/domain";

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
]);

const TIKTOK_HOSTS = new Set([
  "tiktok.com",
  "www.tiktok.com",
  "m.tiktok.com",
  "vt.tiktok.com",
  "vm.tiktok.com",
]);

const INSTAGRAM_HOSTS = new Set([
  "instagram.com",
  "www.instagram.com",
  "m.instagram.com",
]);

const SAFE_ID_REGEX = /^[A-Za-z0-9_-]+$/;
const SAFE_IG_USERNAME_REGEX = /^[A-Za-z0-9._]+$/;

export interface ValidatedMediaUrl {
  normalizedUrl: string;
  platform: Platform;
  sourceId: string | null;
}

function assertSafeHostname(hostname: string): string {
  const normalized = hostname.toLowerCase().replace(/\.$/, "");
  if (
    !normalized ||
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized.includes("[") ||
    normalized.includes("]") ||
    isIP(normalized) !== 0
  ) {
    throw new AppError("INVALID_URL", 400, "URL hostname is not allowed.");
  }
  return normalized;
}

function parseYoutubeUrl(parsed: URL, host: string): ValidatedMediaUrl {
  if (host === "youtu.be") {
    const id = parsed.pathname.split("/").filter(Boolean)[0];
    if (!id || !SAFE_ID_REGEX.test(id)) {
      throw new AppError("UNSUPPORTED_OR_PRIVATE", 422, "Unsupported YouTube short URL.");
    }
    return {
      normalizedUrl: `https://www.youtube.com/watch?v=${id}`,
      platform: "youtube",
      sourceId: id,
    };
  }

  const segments = parsed.pathname.split("/").filter(Boolean);
  if (parsed.pathname === "/watch") {
    const videoId = parsed.searchParams.get("v");
    if (!videoId || !SAFE_ID_REGEX.test(videoId)) {
      throw new AppError("UNSUPPORTED_OR_PRIVATE", 422, "YouTube URL is missing a valid video ID.");
    }
    return {
      normalizedUrl: `https://www.youtube.com/watch?v=${videoId}`,
      platform: "youtube",
      sourceId: videoId,
    };
  }

  if (
    segments.length >= 2 &&
    (segments[0] === "shorts" || segments[0] === "embed" || segments[0] === "live")
  ) {
    const videoId = segments[1];
    if (!SAFE_ID_REGEX.test(videoId)) {
      throw new AppError("UNSUPPORTED_OR_PRIVATE", 422, "Invalid YouTube video identifier.");
    }
    return {
      normalizedUrl:
        segments[0] === "shorts"
          ? `https://www.youtube.com/shorts/${videoId}`
          : `https://www.youtube.com/watch?v=${videoId}`,
      platform: "youtube",
      sourceId: videoId,
    };
  }

  throw new AppError("UNSUPPORTED_OR_PRIVATE", 422, "Only individual YouTube videos and Shorts are supported.");
}

function parseTiktokUrl(parsed: URL, host: string): ValidatedMediaUrl {
  const segments = parsed.pathname.split("/").filter(Boolean);

  if (host === "vt.tiktok.com" || host === "vm.tiktok.com") {
    const shortCode = segments[0];
    if (!shortCode || !SAFE_ID_REGEX.test(shortCode)) {
      throw new AppError("UNSUPPORTED_OR_PRIVATE", 422, "Invalid TikTok short link.");
    }
    return {
      normalizedUrl: `https://${host}/${shortCode}`,
      platform: "tiktok",
      sourceId: shortCode,
    };
  }

  if (segments.length >= 3 && segments[0].startsWith("@") && segments[1] === "video") {
    const videoId = segments[2];
    if (!/^\d+$/.test(videoId)) {
      throw new AppError("UNSUPPORTED_OR_PRIVATE", 422, "Invalid TikTok video ID.");
    }
    return {
      normalizedUrl: `https://www.tiktok.com/${segments[0]}/video/${videoId}`,
      platform: "tiktok",
      sourceId: videoId,
    };
  }

  if (segments.length >= 2 && segments[0] === "t" && SAFE_ID_REGEX.test(segments[1])) {
    return {
      normalizedUrl: `https://www.tiktok.com/t/${segments[1]}`,
      platform: "tiktok",
      sourceId: segments[1],
    };
  }

  throw new AppError("UNSUPPORTED_OR_PRIVATE", 422, "Only individual TikTok video URLs are supported.");
}

function parseInstagramStoryUrl(parsed: URL): ValidatedMediaUrl {
  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments[0] !== "stories" || segments.length < 2) {
    throw new AppError(
      "UNSUPPORTED_OR_PRIVATE",
      422,
      "Only public Instagram Story URLs (/stories/<username>/<id>) are supported."
    );
  }

  const username = segments[1];
  if (!SAFE_IG_USERNAME_REGEX.test(username) || username === "highlights") {
    throw new AppError(
      "UNSUPPORTED_OR_PRIVATE",
      422,
      "Unsupported Instagram Story username or highlight URL."
    );
  }

  const storyId = segments[2];
  if (storyId !== undefined) {
    if (!/^\d+$/.test(storyId)) {
      throw new AppError("UNSUPPORTED_OR_PRIVATE", 422, "Invalid Instagram Story identifier.");
    }
    return {
      normalizedUrl: `https://www.instagram.com/stories/${username}/${storyId}/`,
      platform: "instagram_story",
      sourceId: storyId,
    };
  }

  return {
    normalizedUrl: `https://www.instagram.com/stories/${username}/`,
    platform: "instagram_story",
    sourceId: null,
  };
}

export function validateMediaUrl(rawUrl: string): ValidatedMediaUrl {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048 || /[\u0000-\u001F\u007F]/.test(trimmed)) {
    throw new AppError("INVALID_URL", 400, "URL is empty or contains invalid characters.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch (error) {
    if (error instanceof TypeError) {
      throw new AppError("INVALID_URL", 400, "URL format is invalid.");
    }
    throw error;
  }

  if (parsed.protocol !== "https:") {
    throw new AppError("INVALID_URL", 400, "Only HTTPS URLs are accepted.");
  }

  if (parsed.username || parsed.password) {
    throw new AppError("INVALID_URL", 400, "URLs containing credentials are rejected.");
  }

  if (parsed.port !== "" && parsed.port !== "443") {
    throw new AppError("INVALID_URL", 400, "Non-standard URL ports are rejected.");
  }

  const host = assertSafeHostname(parsed.hostname);

  if (YOUTUBE_HOSTS.has(host)) {
    return parseYoutubeUrl(parsed, host);
  }

  if (TIKTOK_HOSTS.has(host)) {
    return parseTiktokUrl(parsed, host);
  }

  if (INSTAGRAM_HOSTS.has(host)) {
    return parseInstagramStoryUrl(parsed);
  }

  throw new AppError(
    "INVALID_URL",
    400,
    "Domain is not supported. Use YouTube, TikTok, or Instagram Story URLs."
  );
}
