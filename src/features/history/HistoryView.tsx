"use client";

import * as Dialog from "@radix-ui/react-dialog";
import * as Select from "@radix-ui/react-select";
import {
  ArrowCounterClockwise,
  CaretDown,
  CaretLeft,
  CaretRight,
  Check,
  DownloadSimple,
  FilmSlate,
  MagnifyingGlass,
  Trash,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/design-system/components/Button";
import { StatusBadge } from "@/design-system/components/StatusBadge";
import { TextInput } from "@/design-system/components/TextInput";
import { useAuth } from "@/features/auth/AuthContext";
import { isSafeHttpsUrl, resolveErrorMessage } from "@/features/auth/redirect";
import { id } from "@/lib/i18n/id";
import type {
  HistoryItem,
  HistoryResponse,
  JobStatusResponse,
  OutputFormat,
  Platform,
  RedownloadResponse,
} from "@/lib/types/domain";
import { formatBytes, formatRelativeMinutes } from "@/lib/utils";

type PlatformFilter = "all" | Platform;
type FormatFilter = "all" | OutputFormat;

interface HistoryListState {
  items: HistoryItem[];
  page: number;
  total: number;
  hasNext: boolean;
  fetchedAtMs: number;
}

interface ActiveReconvertJob {
  jobId: string;
  title: string | null;
  progressPct: number;
  stage: string;
  status: JobStatusResponse["status"];
  downloadUrl: string | null;
  remainingMinutes: number | null;
  errorMessage: string | null;
}

interface ApiErrorPayload {
  error?: {
    code?: string;
    message?: string;
  };
}

const PAGE_LIMIT = 15;
const POLL_DELAYS_MS = [1200, 1600, 2000, 2500, 3000];

const DATE_FORMATTER = new Intl.DateTimeFormat("id-ID", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function formatCreatedAt(iso: string): string {
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) {
    return "-";
  }
  return DATE_FORMATTER.format(new Date(timestamp));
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

function ItemThumbnail({ src, title }: { src: string | null; title: string | null }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const canRender = isSafeHttpsUrl(src) && failedSrc !== src;

  return (
    <div className="relative h-12 w-20 shrink-0 overflow-hidden rounded-[8px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-subtle)]">
      {canRender ? (
        <Image
          src={src}
          alt={title ?? id.brand.name}
          fill
          unoptimized
          sizes="80px"
          className="object-cover"
          onError={() => setFailedSrc(src)}
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-[color:var(--text-secondary)]">
          <FilmSlate size={18} aria-hidden="true" />
        </div>
      )}
    </div>
  );
}

export function HistoryView() {
  const router = useRouter();
  const shouldReduceMotion = useReducedMotion();
  const { user, isLoading: authLoading, refreshSession } = useAuth();

  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>("all");
  const [formatFilter, setFormatFilter] = useState<FormatFilter>("all");
  const [page, setPage] = useState(1);

  const [historyData, setHistoryData] = useState<HistoryListState | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<HistoryItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const [reconvertJob, setReconvertJob] = useState<ActiveReconvertJob | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollAttemptRef = useRef<number>(0);
  const pollAbortRef = useRef<AbortController | null>(null);
  const activeJobIdRef = useRef<string | null>(null);
  const isMountedRef = useRef<boolean>(true);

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

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopPolling();
    };
  }, [stopPolling]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!authLoading && !user) {
      router.replace("/login?next=/history");
    }
  }, [authLoading, user, router]);

  const loadHistory = useCallback(
    async (signal?: AbortSignal) => {
      if (!user) {
        return;
      }

      setIsLoading(true);
      setLoadError(null);

      const params = new URLSearchParams({
        page: String(page),
        limit: String(PAGE_LIMIT),
        platform: platformFilter,
        format: formatFilter,
      });
      if (debouncedQuery) {
        params.set("q", debouncedQuery);
      }

      let response: Response;
      try {
        response = await fetch(`/api/history?${params.toString()}`, {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          signal,
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        if (error instanceof TypeError) {
          if (isMountedRef.current) {
            setLoadError(id.errors.INTERNAL_ERROR);
            setIsLoading(false);
          }
          return;
        }
        throw error;
      }

      if (response.status === 401) {
        const refreshedUser = await refreshSession();
        if (!refreshedUser) {
          router.replace("/login?next=/history");
          return;
        }
        try {
          response = await fetch(`/api/history?${params.toString()}`, {
            method: "GET",
            credentials: "same-origin",
            cache: "no-store",
            signal,
          });
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") {
            return;
          }
          if (error instanceof TypeError) {
            if (isMountedRef.current) {
              setLoadError(id.errors.INTERNAL_ERROR);
              setIsLoading(false);
            }
            return;
          }
          throw error;
        }
      }

      if (!isMountedRef.current || signal?.aborted) {
        return;
      }

      if (!response.ok) {
        const errorBody = await parseJsonSafe<ApiErrorPayload>(response);
        setLoadError(resolveErrorMessage(errorBody?.error?.code));
        setIsLoading(false);
        return;
      }

      const payload = await parseJsonSafe<HistoryResponse>(response);
      if (!payload) {
        setLoadError(id.errors.INTERNAL_ERROR);
        setIsLoading(false);
        return;
      }

      setHistoryData({
        items: payload.items,
        page: payload.pagination.page,
        total: payload.pagination.total,
        hasNext: payload.pagination.hasNext,
        fetchedAtMs: Date.now(),
      });
      setIsLoading(false);
    },
    [user, page, platformFilter, formatFilter, debouncedQuery, refreshSession, router]
  );

  useEffect(() => {
    if (!user) {
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void loadHistory(controller.signal);
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [user, loadHistory]);

  const pollReconvertJob = useCallback(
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
            setReconvertJob((prev) =>
              prev
                ? { ...prev, status: "failed", errorMessage: id.errors.WORKER_UNAVAILABLE }
                : prev
            );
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
        setReconvertJob((prev) =>
          prev
            ? {
                ...prev,
                status: "failed",
                errorMessage: resolveErrorMessage(errorBody?.error?.code),
              }
            : prev
        );
        return;
      }

      const statusPayload = await parseJsonSafe<JobStatusResponse>(response);
      if (!statusPayload) {
        return;
      }

      setReconvertJob({
        jobId: statusPayload.id,
        title: statusPayload.title,
        progressPct: statusPayload.progressPct,
        stage: statusPayload.stage,
        status: statusPayload.status,
        downloadUrl: statusPayload.downloadUrl,
        remainingMinutes: formatRelativeMinutes(statusPayload.expiresAt),
        errorMessage:
          statusPayload.status === "failed"
            ? resolveErrorMessage(
                statusPayload.errorCode,
                statusPayload.errorMessage ?? id.converter.stages.failed
              )
            : null,
      });

      if (
        statusPayload.status === "completed" ||
        statusPayload.status === "failed" ||
        statusPayload.status === "cancelled" ||
        statusPayload.status === "expired"
      ) {
        stopPolling();
        void loadHistory();
        return;
      }

      const delayIndex = Math.min(pollAttemptRef.current, POLL_DELAYS_MS.length - 1);
      pollAttemptRef.current += 1;
      pollTimerRef.current = setTimeout(() => {
        void poll(jobId);
      }, POLL_DELAYS_MS[delayIndex]);
    },
    [stopPolling, loadHistory]
  );

  const fetchWithAuthRetry = useCallback(
    async (input: string, init: RequestInit): Promise<Response | null> => {
      let response = await fetch(input, {
        ...init,
        credentials: "same-origin",
      });
      if (response.status === 401) {
        const refreshedUser = await refreshSession();
        if (!refreshedUser) {
          router.replace("/login?next=/history");
          return null;
        }
        response = await fetch(input, {
          ...init,
          credentials: "same-origin",
        });
        if (response.status === 401) {
          router.replace("/login?next=/history");
          return null;
        }
      }
      return response;
    },
    [refreshSession, router]
  );

  const handleRedownload = async (item: HistoryItem) => {
    setBusyItemId(item.id);
    try {
      const response = await fetchWithAuthRetry(
        `/api/history/${encodeURIComponent(item.id)}/redownload`,
        { method: "POST" }
      );
      if (!response) {
        return;
      }

      if (!response.ok) {
        const errorBody = await parseJsonSafe<ApiErrorPayload>(response);
        toast.error(resolveErrorMessage(errorBody?.error?.code, id.history.toast.redownloadFailed));
        return;
      }

      const payload = await parseJsonSafe<RedownloadResponse>(response);
      if (!payload) {
        toast.error(id.history.toast.redownloadFailed);
        return;
      }

      if (payload.mode === "instant") {
        window.location.assign(payload.downloadUrl);
        return;
      }

      stopPolling();
      activeJobIdRef.current = payload.jobId;
      pollAttemptRef.current = 0;
      setReconvertJob({
        jobId: payload.jobId,
        title: item.title,
        progressPct: 0,
        stage: "queued",
        status: "queued",
        downloadUrl: null,
        remainingMinutes: null,
        errorMessage: null,
      });
      toast.success(id.history.toast.reconvertStarted);
      void loadHistory();
      void pollReconvertJob(payload.jobId);
    } catch (error) {
      if (error instanceof TypeError) {
        toast.error(id.history.toast.redownloadFailed);
        return;
      }
      throw error;
    } finally {
      if (isMountedRef.current) {
        setBusyItemId(null);
      }
    }
  };

  const handleCancelReconvert = async () => {
    const jobId = activeJobIdRef.current;
    stopPolling();
    activeJobIdRef.current = null;
    if (jobId) {
      try {
        await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
          method: "DELETE",
          credentials: "same-origin",
        });
      } catch (error) {
        if (!(error instanceof TypeError)) {
          throw error;
        }
      }
    }
    setReconvertJob(null);
    void loadHistory();
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) {
      return;
    }
    setIsDeleting(true);
    try {
      const response = await fetchWithAuthRetry(
        `/api/history/${encodeURIComponent(deleteTarget.id)}`,
        { method: "DELETE" }
      );
      if (!response) {
        return;
      }

      if (!response.ok) {
        const errorBody = await parseJsonSafe<ApiErrorPayload>(response);
        toast.error(resolveErrorMessage(errorBody?.error?.code, id.history.toast.deleteFailed));
        return;
      }

      toast.success(id.history.toast.deleted);
      setDeleteTarget(null);
      void loadHistory();
    } catch (error) {
      if (error instanceof TypeError) {
        toast.error(id.history.toast.deleteFailed);
        return;
      }
      throw error;
    } finally {
      if (isMountedRef.current) {
        setIsDeleting(false);
      }
    }
  };

  const clearFilters = () => {
    setSearchInput("");
    setDebouncedQuery("");
    setPlatformFilter("all");
    setFormatFilter("all");
    setPage(1);
  };

  if (authLoading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="h-10 w-60 animate-pulse rounded bg-[color:var(--surface-subtle)] motion-reduce:animate-none" />
        <div className="h-14 w-full animate-pulse rounded-[12px] bg-[color:var(--surface-subtle)] motion-reduce:animate-none" />
        <div className="h-44 w-full animate-pulse rounded-[14px] bg-[color:var(--surface-subtle)] motion-reduce:animate-none" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-md rounded-[16px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] p-6 text-center">
        <h1 className="text-lg font-bold text-[color:var(--text-primary)]">
          {id.history.loginRequiredTitle}
        </h1>
        <p className="mt-2 text-sm text-[color:var(--text-secondary)]">
          {id.history.loginRequiredDescription}
        </p>
        <Link
          href="/login?next=/history"
          className="mt-5 inline-flex min-h-11 items-center justify-center rounded-[12px] bg-[color:var(--accent-cta)] px-5 text-sm font-semibold text-white hover:bg-[color:var(--accent-cta-hover)]"
        >
          {id.nav.login}
        </Link>
      </div>
    );
  }

  const isFiltered =
    debouncedQuery.length > 0 || platformFilter !== "all" || formatFilter !== "all";
  const items = historyData?.items ?? [];
  const fetchedAtMs = historyData?.fetchedAtMs ?? 0;

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-[clamp(1.625rem,3.4vw,2.125rem)] font-bold tracking-[-0.025em] text-[color:var(--text-primary)]">
          {id.history.title}
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-[color:var(--text-secondary)] sm:text-[15px]">
          {id.history.subtitle}
        </p>
      </div>

      <AnimatePresence>
        {reconvertJob ? (
          <motion.div
            key={reconvertJob.jobId}
            initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
            transition={{
              duration: shouldReduceMotion ? 0.12 : 0.22,
              ease: [0.22, 1, 0.36, 1],
            }}
            className="space-y-3 rounded-[14px] border border-[color:var(--border-control)] bg-[color:var(--surface-solid)] p-4"
          >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 space-y-1">
              <StatusBadge
                status={reconvertJob.status}
                label={id.status.jobs[reconvertJob.status]}
              />
              <p className="truncate text-sm font-semibold text-[color:var(--text-primary)]">
                {reconvertJob.title ?? id.converter.states.convertingTitle}
              </p>
            </div>
            {reconvertJob.status === "queued" || reconvertJob.status === "processing" ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handleCancelReconvert()}
              >
                {id.converter.cancelButton}
              </Button>
            ) : (
              <button
                type="button"
                aria-label={id.history.dismissReconvert}
                onClick={() => setReconvertJob(null)}
                className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-[10px] text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-subtle)]"
              >
                <X size={16} aria-hidden="true" />
              </button>
            )}
          </div>

          {reconvertJob.status === "queued" || reconvertJob.status === "processing" ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="text-[color:var(--text-secondary)]">
                  {(() => {
                    const stageLabels: Record<string, string> = id.converter.stages;
                    return Object.prototype.hasOwnProperty.call(stageLabels, reconvertJob.stage)
                      ? stageLabels[reconvertJob.stage]
                      : id.converter.stages.queued;
                  })()}
                </span>
                <span className="font-mono tabular-nums font-semibold text-[color:var(--text-primary)]">
                  {Math.round(reconvertJob.progressPct)}%
                </span>
              </div>
              <div
                role="progressbar"
                aria-label={id.converter.states.convertingTitle}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(reconvertJob.progressPct)}
                className="h-2 w-full overflow-hidden rounded-full bg-[color:var(--surface-subtle)]"
              >
                <div
                  style={{ width: `${Math.max(0, Math.min(100, reconvertJob.progressPct))}%` }}
                  className="h-full rounded-full bg-[color:var(--accent-primary)] transition-[width] duration-300 motion-reduce:transition-none"
                />
              </div>
            </div>
          ) : reconvertJob.status === "completed" && reconvertJob.downloadUrl ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-[color:var(--text-secondary)]">
                {reconvertJob.remainingMinutes !== null
                  ? id.converter.states.completedTtlNotice(Math.max(1, reconvertJob.remainingMinutes))
                  : id.converter.states.completedTtlFallback}
              </p>
              <a
                href={reconvertJob.downloadUrl}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] bg-[color:var(--accent-cta)] px-4 text-sm font-semibold text-white hover:bg-[color:var(--accent-cta-hover)]"
              >
                <DownloadSimple size={16} weight="bold" aria-hidden="true" />
                <span>{id.converter.downloadButton}</span>
              </a>
            </div>
          ) : reconvertJob.errorMessage ? (
            <p className="text-xs font-medium text-[color:var(--status-error-fg)]">
              {reconvertJob.errorMessage}
            </p>
          ) : null}
          </motion.div>
        ) : null}
      </AnimatePresence>

      <div className="flex flex-col gap-3 rounded-[14px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] p-4 md:flex-row md:items-end">
        <div className="min-w-0 flex-1">
          <TextInput
            label={id.history.searchPlaceholder}
            hideLabel
            placeholder={id.history.searchPlaceholder}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            leadingIcon={<MagnifyingGlass size={16} />}
            trailingElement={
              searchInput.length > 0 ? (
                <button
                  type="button"
                  aria-label={id.converter.clearButton}
                  onClick={() => setSearchInput("")}
                  className="-mr-2 inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-[10px] text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-subtle)]"
                >
                  <X size={15} aria-hidden="true" />
                </button>
              ) : null
            }
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5 md:flex md:items-end">
          <div className="space-y-1">
            <label
              htmlFor="history-platform-filter"
              className="block text-xs font-semibold text-[color:var(--text-secondary)]"
            >
              {id.history.platformFilterLabel}
            </label>
            <Select.Root
              value={platformFilter}
              onValueChange={(val) => {
                setPlatformFilter(val as PlatformFilter);
                setPage(1);
              }}
            >
              <Select.Trigger
                id="history-platform-filter"
                className="inline-flex min-h-11 w-full min-w-[140px] cursor-pointer items-center justify-between gap-2 rounded-[10px] border border-[color:var(--border-control)] bg-[color:var(--surface-solid)] px-3 text-sm text-[color:var(--text-primary)]"
              >
                <Select.Value />
                <Select.Icon>
                  <CaretDown size={15} aria-hidden="true" className="shrink-0 text-[color:var(--text-secondary)]" />
                </Select.Icon>
              </Select.Trigger>
              <Select.Portal>
                <Select.Content
                  position="popper"
                  sideOffset={6}
                  className="z-50 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-[12px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] shadow-[0_14px_32px_-12px_rgba(15,17,22,0.28)]"
                >
                  <Select.Viewport className="p-1">
                    <Select.Item
                      value="all"
                      className="flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-[8px] px-3 text-sm text-[color:var(--text-primary)] outline-none data-[highlighted]:bg-[color:var(--surface-subtle)]"
                    >
                      <Select.ItemText>{id.history.allPlatforms}</Select.ItemText>
                      <Select.ItemIndicator>
                        <Check size={14} weight="bold" aria-hidden="true" />
                      </Select.ItemIndicator>
                    </Select.Item>
                    {(["youtube", "tiktok", "instagram_story"] as const).map((plat) => (
                      <Select.Item
                        key={plat}
                        value={plat}
                        className="flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-[8px] px-3 text-sm text-[color:var(--text-primary)] outline-none data-[highlighted]:bg-[color:var(--surface-subtle)]"
                      >
                        <Select.ItemText>{id.status.platformNames[plat]}</Select.ItemText>
                        <Select.ItemIndicator>
                          <Check size={14} weight="bold" aria-hidden="true" />
                        </Select.ItemIndicator>
                      </Select.Item>
                    ))}
                  </Select.Viewport>
                </Select.Content>
              </Select.Portal>
            </Select.Root>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="history-format-filter"
              className="block text-xs font-semibold text-[color:var(--text-secondary)]"
            >
              {id.history.formatFilterLabel}
            </label>
            <Select.Root
              value={formatFilter}
              onValueChange={(val) => {
                setFormatFilter(val as FormatFilter);
                setPage(1);
              }}
            >
              <Select.Trigger
                id="history-format-filter"
                className="inline-flex min-h-11 w-full min-w-[130px] cursor-pointer items-center justify-between gap-2 rounded-[10px] border border-[color:var(--border-control)] bg-[color:var(--surface-solid)] px-3 text-sm text-[color:var(--text-primary)]"
              >
                <Select.Value />
                <Select.Icon>
                  <CaretDown size={15} aria-hidden="true" className="shrink-0 text-[color:var(--text-secondary)]" />
                </Select.Icon>
              </Select.Trigger>
              <Select.Portal>
                <Select.Content
                  position="popper"
                  sideOffset={6}
                  className="z-50 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-[12px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] shadow-[0_14px_32px_-12px_rgba(15,17,22,0.28)]"
                >
                  <Select.Viewport className="p-1">
                    <Select.Item
                      value="all"
                      className="flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-[8px] px-3 text-sm text-[color:var(--text-primary)] outline-none data-[highlighted]:bg-[color:var(--surface-subtle)]"
                    >
                      <Select.ItemText>{id.history.allFormats}</Select.ItemText>
                      <Select.ItemIndicator>
                        <Check size={14} weight="bold" aria-hidden="true" />
                      </Select.ItemIndicator>
                    </Select.Item>
                    {(["mp3", "mp4", "image"] as const).map((fmt) => (
                      <Select.Item
                        key={fmt}
                        value={fmt}
                        className="flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-[8px] px-3 text-sm text-[color:var(--text-primary)] outline-none data-[highlighted]:bg-[color:var(--surface-subtle)]"
                      >
                        <Select.ItemText>{id.converter.formats[fmt]}</Select.ItemText>
                        <Select.ItemIndicator>
                          <Check size={14} weight="bold" aria-hidden="true" />
                        </Select.ItemIndicator>
                      </Select.Item>
                    ))}
                  </Select.Viewport>
                </Select.Content>
              </Select.Portal>
            </Select.Root>
          </div>
        </div>

        {isFiltered ? (
          <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
            {id.converter.clearButton}
          </Button>
        ) : null}
      </div>

      {isLoading ? (
        <div
          aria-busy="true"
          className="space-y-3 rounded-[14px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] p-5"
        >
          <p className="text-sm text-[color:var(--text-secondary)]">{id.history.loading}</p>
          {[0, 1, 2].map((index) => (
            <div
              key={index}
              className="h-16 w-full animate-pulse rounded-[10px] bg-[color:var(--surface-subtle)] motion-reduce:animate-none"
            />
          ))}
        </div>
      ) : loadError ? (
        <div
          role="alert"
          className="flex flex-col items-start gap-3 rounded-[14px] border border-[color:var(--status-error-fg)]/35 bg-[color:var(--status-error-bg)] p-5 text-[color:var(--status-error-fg)]"
        >
          <div className="flex items-start gap-2.5">
            <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <p className="text-sm font-medium">{loadError}</p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            leadingIcon={<ArrowCounterClockwise size={15} weight="bold" />}
            onClick={() => void loadHistory()}
          >
            {id.converter.retryButton}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-[14px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] px-6 py-12 text-center">
          <h2 className="text-base font-bold text-[color:var(--text-primary)]">
            {isFiltered ? id.history.filteredEmptyTitle : id.history.emptyTitle}
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-[color:var(--text-secondary)]">
            {isFiltered
              ? id.history.filteredEmptyDescription
              : id.history.emptyDescription}
          </p>
          <div className="mt-5">
            {isFiltered ? (
              <Button type="button" variant="secondary" size="md" onClick={clearFilters}>
                {id.converter.clearButton}
              </Button>
            ) : (
              <Link
                href="/"
                className="inline-flex min-h-11 items-center justify-center rounded-[12px] bg-[color:var(--accent-cta)] px-5 text-sm font-semibold text-white hover:bg-[color:var(--accent-cta-hover)]"
              >
                {id.history.startConverting}
              </Link>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="space-y-3 md:hidden">
            {items.map((item, index) => {
              const remainingMinutes = item.canInstantRedownload
                ? formatRelativeMinutes(item.expiresAt, fetchedAtMs)
                : null;
              const isActiveAction = busyItemId === item.id;

              return (
                <motion.article
                  key={item.id}
                  initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: shouldReduceMotion ? 0.12 : 0.22,
                    delay: shouldReduceMotion ? 0 : Math.min(index, 6) * 0.03,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                  className="space-y-3 rounded-[14px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] p-4"
                >
                  <div className="flex items-start gap-3">
                    <ItemThumbnail src={item.thumbnailUrl} title={item.title} />
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="line-clamp-2 text-sm font-semibold text-[color:var(--text-primary)]">
                        {item.title ?? item.sourceUrl}
                      </p>
                      <p className="text-xs text-[color:var(--text-secondary)]">
                        {id.status.platformNames[item.platform]} ·{" "}
                        {item.outputFormat.toUpperCase()}{" "}
                        <span className="font-mono">{item.quality}</span>
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[color:var(--text-secondary)]">
                    <StatusBadge
                      status={item.canInstantRedownload ? "completed" : item.status}
                      label={
                        item.canInstantRedownload && remainingMinutes !== null
                          ? id.history.badges.activeTtl(Math.max(1, remainingMinutes))
                          : id.status.jobs[item.status]
                      }
                    />
                    <span className="font-mono tabular-nums">
                      {formatBytes(item.fileSizeBytes)}
                    </span>
                  </div>

                  <p className="font-mono text-xs tabular-nums text-[color:var(--text-secondary)]">
                    {formatCreatedAt(item.createdAt)}
                  </p>

                  <div className="flex items-center gap-2 pt-1">
                    <Button
                      type="button"
                      variant={item.canInstantRedownload ? "primary" : "secondary"}
                      size="sm"
                      isLoading={isActiveAction}
                      leadingIcon={
                        item.canInstantRedownload ? (
                          <DownloadSimple size={15} weight="bold" />
                        ) : (
                          <ArrowCounterClockwise size={15} weight="bold" />
                        )
                      }
                      onClick={() => void handleRedownload(item)}
                      className="flex-1"
                    >
                      {item.canInstantRedownload
                        ? id.history.actions.downloadInstant
                        : id.history.actions.reconvert}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={id.history.actions.delete}
                      onClick={() => setDeleteTarget(item)}
                      className="min-w-11 px-2 text-[color:var(--status-error-fg)] hover:bg-[color:var(--status-error-bg)]"
                    >
                      <Trash size={16} aria-hidden="true" />
                    </Button>
                  </div>
                </motion.article>
              );
            })}
          </div>

          <div className="hidden overflow-x-auto rounded-[14px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] md:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="border-b border-[color:var(--border-subtle)] bg-[color:var(--surface-subtle)]/55 text-xs font-semibold tracking-[0.02em] uppercase text-[color:var(--text-secondary)]">
                <tr>
                  <th scope="col" className="px-4 py-3">
                    {id.history.columns.media}
                  </th>
                  <th scope="col" className="px-4 py-3 whitespace-nowrap">
                    {id.history.columns.format}
                  </th>
                  <th scope="col" className="px-4 py-3 whitespace-nowrap">
                    {id.history.columns.size}
                  </th>
                  <th scope="col" className="px-4 py-3 whitespace-nowrap">
                    {id.history.columns.status}
                  </th>
                  <th scope="col" className="px-4 py-3 whitespace-nowrap">
                    {id.history.columns.created}
                  </th>
                  <th scope="col" className="px-4 py-3 text-right whitespace-nowrap">
                    {id.history.columns.actions}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[color:var(--border-subtle)]">
                {items.map((item, index) => {
                  const remainingMinutes = item.canInstantRedownload
                    ? formatRelativeMinutes(item.expiresAt, fetchedAtMs)
                    : null;
                  const isActiveAction = busyItemId === item.id;

                  return (
                    <motion.tr
                      key={item.id}
                      initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{
                        duration: shouldReduceMotion ? 0.12 : 0.22,
                        delay: shouldReduceMotion ? 0 : Math.min(index, 6) * 0.03,
                        ease: [0.22, 1, 0.36, 1],
                      }}
                      className="align-middle"
                    >
                      <td className="px-4 py-3">
                        <div className="flex max-w-[340px] min-w-0 items-center gap-3">
                          <ItemThumbnail src={item.thumbnailUrl} title={item.title} />
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-[color:var(--text-primary)]">
                              {item.title ?? item.sourceUrl}
                            </p>
                            <p className="truncate text-xs text-[color:var(--text-secondary)]">
                              {id.status.platformNames[item.platform]}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="font-mono text-xs font-medium text-[color:var(--text-primary)]">
                          {item.outputFormat.toUpperCase()} · {item.quality}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums whitespace-nowrap text-[color:var(--text-secondary)]">
                        {formatBytes(item.fileSizeBytes)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <StatusBadge
                          status={item.canInstantRedownload ? "completed" : item.status}
                          label={
                            item.canInstantRedownload && remainingMinutes !== null
                              ? id.history.badges.activeTtl(Math.max(1, remainingMinutes))
                              : id.status.jobs[item.status]
                          }
                        />
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums whitespace-nowrap text-[color:var(--text-secondary)]">
                        {formatCreatedAt(item.createdAt)}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            variant={item.canInstantRedownload ? "primary" : "secondary"}
                            size="sm"
                            isLoading={isActiveAction}
                            onClick={() => void handleRedownload(item)}
                          >
                            {item.canInstantRedownload
                              ? id.history.actions.downloadInstant
                              : id.history.actions.reconvert}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={id.history.actions.delete}
                            onClick={() => setDeleteTarget(item)}
                            className="min-w-11 px-2 text-[color:var(--status-error-fg)] hover:bg-[color:var(--status-error-bg)]"
                          >
                            <Trash size={16} aria-hidden="true" />
                          </Button>
                        </div>
                      </td>
                    </motion.tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {historyData ? (
            <div className="flex flex-col items-center justify-between gap-3 pt-2 sm:flex-row">
              <p className="font-mono text-xs tabular-nums text-[color:var(--text-secondary)]">
                {id.history.paginationSummary(historyData.page, historyData.total)}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={historyData.page <= 1}
                  leadingIcon={<CaretLeft size={15} weight="bold" />}
                  onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                >
                  {id.history.actions.previousPage}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!historyData.hasNext}
                  trailingIcon={<CaretRight size={15} weight="bold" />}
                  onClick={() => setPage((prev) => prev + 1)}
                >
                  {id.history.actions.nextPage}
                </Button>
              </div>
            </div>
          ) : null}
        </>
      )}

      <Dialog.Root
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open && !isDeleting) {
            setDeleteTarget(null);
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="cc-overlay fixed inset-0 z-50 bg-black/45" />
          <Dialog.Content className="cc-dialog-panel fixed top-1/2 left-1/2 z-50 w-[min(420px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-[16px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] p-6 shadow-[0_20px_48px_-16px_rgba(0,0,0,0.4)] focus:outline-none">
            <Dialog.Title className="text-base font-bold text-[color:var(--text-primary)]">
              {id.history.deleteDialog.title}
            </Dialog.Title>
            <Dialog.Description className="mt-2 text-sm leading-relaxed text-[color:var(--text-secondary)]">
              {id.history.deleteDialog.description}
            </Dialog.Description>
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Dialog.Close asChild>
                <Button type="button" variant="secondary" size="md" disabled={isDeleting}>
                  {id.history.deleteDialog.cancel}
                </Button>
              </Dialog.Close>
              <Button
                type="button"
                variant="danger"
                size="md"
                isLoading={isDeleting}
                onClick={() => void handleConfirmDelete()}
              >
                {id.history.deleteDialog.confirm}
              </Button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
