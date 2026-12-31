"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveErrorMessage } from "@/features/auth/redirect";
import { id } from "@/lib/i18n/id";
import type {
  FormatOption,
  JobCreateResponse,
  JobStatusResponse,
  MetadataResponse,
  OutputFormat,
  Platform,
} from "@/lib/types/domain";
import { formatRelativeMinutes } from "@/lib/utils";

export type ConverterState =
  | "empty"
  | "fetching"
  | "ready"
  | "converting"
  | "done"
  | "error";

export type ConverterErrorKind = "error" | "cancelled" | "expired";

export interface JobSnapshot extends JobStatusResponse {
  remainingMinutes: number | null;
}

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

const YOUTUBE_ID_REGEX = /^[A-Za-z0-9_-]{6,20}$/;
const POLL_DELAYS_MS = [1200, 1600, 2000, 2500, 3000];

interface ApiErrorPayload {
  error?: {
    code?: string;
    message?: string;
  };
}

export function detectPlatformFromUrl(rawUrl: string): Platform | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch (error) {
    if (error instanceof TypeError) {
      return null;
    }
    throw error;
  }

  if (parsed.protocol !== "https:") {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (YOUTUBE_HOSTS.has(host)) {
    return "youtube";
  }
  if (TIKTOK_HOSTS.has(host)) {
    return "tiktok";
  }
  if (INSTAGRAM_HOSTS.has(host) && parsed.pathname.startsWith("/stories/")) {
    return "instagram_story";
  }
  return null;
}

function getAvailableFormats(metadata: MetadataResponse | null): OutputFormat[] {
  if (!metadata) {
    return [];
  }
  const available: OutputFormat[] = [];
  if (metadata.formats.mp3.length > 0) {
    available.push("mp3");
  }
  if (metadata.formats.mp4.length > 0) {
    available.push("mp4");
  }
  if (metadata.formats.image && metadata.formats.image.length > 0) {
    available.push("image");
  }
  return available;
}

function getOptionsForFormat(
  metadata: MetadataResponse | null,
  format: OutputFormat
): FormatOption[] {
  if (!metadata) {
    return [];
  }
  if (format === "mp3") {
    return metadata.formats.mp3;
  }
  if (format === "mp4") {
    return metadata.formats.mp4;
  }
  return metadata.formats.image ?? [];
}

function pickDefaultFormatAndQuality(metadata: MetadataResponse): {
  format: OutputFormat;
  quality: string;
} {
  const availableFormats = getAvailableFormats(metadata);
  const defaultFormat: OutputFormat = availableFormats.includes("mp3")
    ? "mp3"
    : availableFormats[0] ?? "mp4";
  const options = getOptionsForFormat(metadata, defaultFormat);
  const preferred =
    defaultFormat === "mp3"
      ? options.find((item) => item.quality === "192k") ?? options[0]
      : defaultFormat === "mp4"
        ? options.find((item) => item.quality === "720p" || item.quality === "hd") ??
          options[0]
        : options[0];

  return {
    format: defaultFormat,
    quality: preferred?.quality ?? "",
  };
}

function resolveInitialUrlFromParams(
  vParam: string | null,
  urlParam: string | null
): { url: string; platform: Platform } | null {
  if (urlParam && urlParam.trim().length > 0) {
    const trimmed = urlParam.trim();
    return {
      url: trimmed,
      platform: detectPlatformFromUrl(trimmed) ?? "youtube",
    };
  }

  if (vParam && vParam.trim().length > 0) {
    const trimmed = vParam.trim();
    if (YOUTUBE_ID_REGEX.test(trimmed)) {
      return {
        url: `https://www.youtube.com/watch?v=${trimmed}`,
        platform: "youtube",
      };
    }
    return {
      url: trimmed,
      platform: detectPlatformFromUrl(trimmed) ?? "youtube",
    };
  }

  return null;
}

async function parseJsonSafe<T>(response: Response): Promise<T | null> {
  try {
    return (await response.json()) as T;
  } catch (error) {
    if (error instanceof SyntaxError) {
      return null;
    }
    throw error;
  }
}

export function useConverter() {
  const searchParams = useSearchParams();
  const initialInput = useMemo(
    () =>
      resolveInitialUrlFromParams(
        searchParams.get("v"),
        searchParams.get("url")
      ),
    [searchParams]
  );

  const [state, setState] = useState<ConverterState>("empty");
  const [platform, setPlatform] = useState<Platform>(
    initialInput?.platform ?? "youtube"
  );
  const [url, setUrlState] = useState<string>(initialInput?.url ?? "");
  const [metadata, setMetadata] = useState<MetadataResponse | null>(null);
  const [selectedFormat, setSelectedFormatState] = useState<OutputFormat>("mp3");
  const [selectedQuality, setSelectedQuality] = useState<string>("");
  const [job, setJob] = useState<JobSnapshot | null>(null);
  const [errorKind, setErrorKind] = useState<ConverterErrorKind>("error");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isCancelling, setIsCancelling] = useState<boolean>(false);

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollAttemptRef = useRef<number>(0);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const pollAbortRef = useRef<AbortController | null>(null);
  const activeJobIdRef = useRef<string | null>(null);
  const didBootstrapRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  const lastSubmittedUrlRef = useRef<string>("");

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (pollAbortRef.current) {
      pollAbortRef.current.abort();
      pollAbortRef.current = null;
    }
  }, []);

  const stopMetadataFetch = useCallback(() => {
    if (fetchAbortRef.current) {
      fetchAbortRef.current.abort();
      fetchAbortRef.current = null;
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopPolling();
      stopMetadataFetch();
    };
  }, [stopPolling, stopMetadataFetch]);

  const pollJobStatus = useCallback(
    async function poll(jobId: string): Promise<void> {
      if (!isMountedRef.current || activeJobIdRef.current !== jobId) {
        return;
      }

      const controller = new AbortController();
      pollAbortRef.current = controller;

      let response: Response;
      try {
        response = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        if (error instanceof TypeError) {
          if (isMountedRef.current && activeJobIdRef.current === jobId) {
            setErrorKind("error");
            setErrorMessage(id.errors.WORKER_UNAVAILABLE);
            setState("error");
          }
          return;
        }
        throw error;
      }

      if (!isMountedRef.current || activeJobIdRef.current !== jobId) {
        return;
      }

      if (!response.ok) {
        const errorBody = await parseJsonSafe<ApiErrorPayload>(response);
        setErrorKind("error");
        setErrorMessage(resolveErrorMessage(errorBody?.error?.code));
        setState("error");
        return;
      }

      const statusPayload = await parseJsonSafe<JobStatusResponse>(response);
      if (!statusPayload) {
        setErrorKind("error");
        setErrorMessage(id.errors.INTERNAL_ERROR);
        setState("error");
        return;
      }

      const snapshot: JobSnapshot = {
        ...statusPayload,
        remainingMinutes: formatRelativeMinutes(statusPayload.expiresAt),
      };
      setJob(snapshot);

      if (statusPayload.status === "completed") {
        stopPolling();
        setState("done");
        return;
      }

      if (statusPayload.status === "cancelled") {
        stopPolling();
        setErrorKind("cancelled");
        setErrorMessage(id.converter.states.cancelledDetail);
        setState("error");
        return;
      }

      if (statusPayload.status === "expired") {
        stopPolling();
        setErrorKind("expired");
        setErrorMessage(id.converter.states.expiredDetail);
        setState("error");
        return;
      }

      if (statusPayload.status === "failed") {
        stopPolling();
        setErrorKind("error");
        setErrorMessage(
          resolveErrorMessage(
            statusPayload.errorCode,
            statusPayload.errorMessage ?? id.converter.stages.failed
          )
        );
        setState("error");
        return;
      }

      const delayIndex = Math.min(pollAttemptRef.current, POLL_DELAYS_MS.length - 1);
      const delayMs = POLL_DELAYS_MS[delayIndex];
      pollAttemptRef.current += 1;

      pollTimerRef.current = setTimeout(() => {
        void poll(jobId);
      }, delayMs);
    },
    [stopPolling]
  );

  const fetchMetadata = useCallback(
    async (rawUrlOverride?: string): Promise<void> => {
      const targetUrl = (rawUrlOverride ?? url).trim();
      if (!targetUrl) {
        setErrorKind("error");
        setErrorMessage(id.errors.INVALID_URL);
        setState("error");
        return;
      }

      const detected = detectPlatformFromUrl(targetUrl);
      if (!detected) {
        setErrorKind("error");
        setErrorMessage(id.errors.INVALID_URL);
        setState("error");
        return;
      }

      stopPolling();
      stopMetadataFetch();
      activeJobIdRef.current = null;
      lastSubmittedUrlRef.current = targetUrl;

      setPlatform(detected);
      setUrlState(targetUrl);
      setErrorMessage(null);
      setErrorKind("error");
      setJob(null);
      setState("fetching");

      const controller = new AbortController();
      fetchAbortRef.current = controller;

      let response: Response;
      try {
        response = await fetch("/api/metadata", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: targetUrl }),
          signal: controller.signal,
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        if (error instanceof TypeError) {
          if (isMountedRef.current) {
            setErrorKind("error");
            setErrorMessage(id.errors.WORKER_UNAVAILABLE);
            setState("error");
          }
          return;
        }
        throw error;
      }

      if (!isMountedRef.current || controller.signal.aborted) {
        return;
      }

      if (!response.ok) {
        const errorBody = await parseJsonSafe<ApiErrorPayload>(response);
        setErrorKind("error");
        setErrorMessage(resolveErrorMessage(errorBody?.error?.code));
        setState("error");
        return;
      }

      const payload = await parseJsonSafe<MetadataResponse>(response);
      if (!payload) {
        setErrorKind("error");
        setErrorMessage(id.errors.INTERNAL_ERROR);
        setState("error");
        return;
      }

      const defaults = pickDefaultFormatAndQuality(payload);
      setPlatform(payload.platform);
      setMetadata(payload);
      setSelectedFormatState(defaults.format);
      setSelectedQuality(defaults.quality);
      setState("ready");
    },
    [url, stopPolling, stopMetadataFetch]
  );

  useEffect(() => {
    if (!initialInput || didBootstrapRef.current) {
      return;
    }
    didBootstrapRef.current = true;
    const timer = setTimeout(() => {
      void fetchMetadata(initialInput.url);
    }, 0);
    return () => clearTimeout(timer);
  }, [initialInput, fetchMetadata]);

  const startConversion = useCallback(async (): Promise<void> => {
    if (!metadata || !selectedQuality) {
      return;
    }

    stopPolling();
    setErrorMessage(null);
    setErrorKind("error");
    setIsCancelling(false);
    setState("converting");
    setJob({
      id: "pending",
      platform: metadata.platform,
      outputFormat: selectedFormat,
      quality: selectedQuality,
      title: metadata.title,
      thumbnailUrl: metadata.thumbnailUrl,
      durationSec: metadata.durationSec,
      status: "queued",
      progressPct: 0,
      stage: "queued",
      fileSizeBytes: null,
      downloadUrl: null,
      errorCode: null,
      errorMessage: null,
      expiresAt: null,
      createdAt: "",
      updatedAt: "",
      remainingMinutes: null,
    });

    let response: Response;
    try {
      response = await fetch("/api/jobs", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: lastSubmittedUrlRef.current || url.trim(),
          platform: metadata.platform,
          outputFormat: selectedFormat,
          quality: selectedQuality,
          title: metadata.title,
          thumbnailUrl: metadata.thumbnailUrl,
          durationSec: metadata.durationSec,
        }),
      });
    } catch (error) {
      if (error instanceof TypeError) {
        if (isMountedRef.current) {
          setErrorKind("error");
          setErrorMessage(id.errors.WORKER_UNAVAILABLE);
          setState("error");
        }
        return;
      }
      throw error;
    }

    if (!isMountedRef.current) {
      return;
    }

    if (!response.ok) {
      const errorBody = await parseJsonSafe<ApiErrorPayload>(response);
      setErrorKind("error");
      setErrorMessage(resolveErrorMessage(errorBody?.error?.code));
      setState("error");
      return;
    }

    const created = await parseJsonSafe<JobCreateResponse>(response);
    if (!created?.jobId) {
      setErrorKind("error");
      setErrorMessage(id.errors.INTERNAL_ERROR);
      setState("error");
      return;
    }

    activeJobIdRef.current = created.jobId;
    pollAttemptRef.current = 0;
    setJob((prev) => (prev ? { ...prev, id: created.jobId } : prev));
    void pollJobStatus(created.jobId);
  }, [metadata, selectedFormat, selectedQuality, url, stopPolling, pollJobStatus]);

  const cancelConversion = useCallback(async (): Promise<void> => {
    const jobId = activeJobIdRef.current;
    stopPolling();
    setIsCancelling(true);

    try {
      if (jobId) {
        await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
          method: "DELETE",
          credentials: "same-origin",
        });
      }
    } catch (error) {
      if (!(error instanceof TypeError)) {
        throw error;
      }
    } finally {
      activeJobIdRef.current = null;
      if (isMountedRef.current) {
        setIsCancelling(false);
        setErrorKind("cancelled");
        setErrorMessage(id.converter.states.cancelledDetail);
        setState("error");
      }
    }
  }, [stopPolling]);

  const setUrl = useCallback((nextUrl: string) => {
    setUrlState(nextUrl);
    const detected = detectPlatformFromUrl(nextUrl);
    if (detected) {
      setPlatform(detected);
    }
  }, []);

  const selectPlatform = useCallback(
    (nextPlatform: Platform) => {
      setPlatform(nextPlatform);
      if (state === "error" || state === "empty") {
        setErrorMessage(null);
        setErrorKind("error");
        setState("empty");
      }
    },
    [state]
  );

  const setSelectedFormat = useCallback(
    (nextFormat: OutputFormat) => {
      setSelectedFormatState(nextFormat);
      const options = getOptionsForFormat(metadata, nextFormat);
      if (options.length > 0) {
        setSelectedQuality(options[0].quality);
      } else {
        setSelectedQuality("");
      }
    },
    [metadata]
  );

  const resetToEmpty = useCallback(() => {
    stopPolling();
    stopMetadataFetch();
    activeJobIdRef.current = null;
    lastSubmittedUrlRef.current = "";
    setUrlState("");
    setMetadata(null);
    setJob(null);
    setErrorMessage(null);
    setErrorKind("error");
    setState("empty");
  }, [stopPolling, stopMetadataFetch]);

  const retryLastAction = useCallback(() => {
    if (metadata && (errorKind === "cancelled" || errorKind === "expired")) {
      setErrorMessage(null);
      setErrorKind("error");
      setJob(null);
      setState("ready");
      return;
    }
    const retryUrl = lastSubmittedUrlRef.current || url;
    if (retryUrl.trim()) {
      void fetchMetadata(retryUrl);
      return;
    }
    resetToEmpty();
  }, [metadata, errorKind, url, fetchMetadata, resetToEmpty]);

  const availableFormats = useMemo(
    () => getAvailableFormats(metadata),
    [metadata]
  );

  const qualityOptions = useMemo(
    () => getOptionsForFormat(metadata, selectedFormat),
    [metadata, selectedFormat]
  );

  const selectedOption = useMemo(
    () =>
      qualityOptions.find((option) => option.quality === selectedQuality) ??
      qualityOptions[0] ??
      null,
    [qualityOptions, selectedQuality]
  );

  const ambientThumbnailUrl =
    (state === "ready" || state === "converting" || state === "done") &&
    metadata?.thumbnailUrl
      ? metadata.thumbnailUrl
      : null;

  return {
    state,
    platform,
    url,
    metadata,
    selectedFormat,
    selectedQuality,
    availableFormats,
    qualityOptions,
    selectedOption,
    job,
    errorKind,
    errorMessage,
    isCancelling,
    ambientThumbnailUrl,
    setUrl,
    selectPlatform,
    setSelectedFormat,
    setSelectedQuality,
    fetchMetadata,
    startConversion,
    cancelConversion,
    retryLastAction,
    resetToEmpty,
  };
}
