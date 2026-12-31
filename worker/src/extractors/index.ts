import { WorkerError } from "../security";
import { instagramStoryExtractor } from "./instagram-story";
import { tiktokExtractor } from "./tiktok";
import type { MediaExtractor, Platform } from "./types";
import { youtubeExtractor } from "./youtube";

const EXTRACTOR_REGISTRY = new Map<Platform, MediaExtractor>([
  [youtubeExtractor.platform, youtubeExtractor],
  [tiktokExtractor.platform, tiktokExtractor],
  [instagramStoryExtractor.platform, instagramStoryExtractor],
]);

export function getExtractor(platform: Platform): MediaExtractor {
  const extractor = EXTRACTOR_REGISTRY.get(platform);
  if (!extractor) {
    throw new WorkerError(
      "BAD_REQUEST",
      400,
      `No extractor registered for platform '${platform}'.`,
    );
  }
  return extractor;
}
