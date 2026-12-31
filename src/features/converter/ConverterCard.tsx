"use client";

import * as Select from "@radix-ui/react-select";
import {
  ArrowCounterClockwise,
  CaretDown,
  Check,
  ClipboardText,
  Clock,
  DownloadSimple,
  FilmSlate,
  LinkSimple,
  MusicNote,
  Image as ImageIcon,
  UserCircle,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Image from "next/image";
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/design-system/components/Button";
import { GlassCard } from "@/design-system/components/GlassCard";
import { PlatformTabs, type PlatformTabItem } from "@/design-system/components/PlatformTabs";
import { StatusBadge } from "@/design-system/components/StatusBadge";
import { TextInput } from "@/design-system/components/TextInput";
import { useAuth } from "@/features/auth/AuthContext";
import { isSafeHttpsUrl } from "@/features/auth/redirect";
import { id } from "@/lib/i18n/id";
import { PLATFORM_EXAMPLES, type OutputFormat } from "@/lib/types/domain";
import { cn, formatBytes, formatDuration } from "@/lib/utils";
import { useConverter } from "./useConverter";

const PLATFORM_TAB_ITEMS: readonly PlatformTabItem[] = [
  { value: "youtube", label: id.status.platformNames.youtube },
  { value: "tiktok", label: id.status.platformNames.tiktok },
  {
    value: "instagram_story",
    label: id.status.platformNames.instagram_story,
    badge: id.brand.betaLabel,
  },
];

function FormatIcon({ format }: { format: OutputFormat }) {
  if (format === "mp3") {
    return <MusicNote size={16} weight="bold" aria-hidden="true" className="shrink-0" />;
  }
  if (format === "mp4") {
    return <FilmSlate size={16} weight="bold" aria-hidden="true" className="shrink-0" />;
  }
  return <ImageIcon size={16} weight="bold" aria-hidden="true" className="shrink-0" />;
}

function MediaThumbnail({
  src,
  alt,
  compact = false,
}: {
  src: string | null;
  alt: string;
  compact?: boolean;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const canRender = isSafeHttpsUrl(src) && failedSrc !== src;

  return (
    <div
      className={cn(
        "relative shrink-0 overflow-hidden rounded-[12px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-subtle)]",
        compact ? "aspect-video w-28 sm:w-32" : "aspect-video w-full sm:w-52"
      )}
    >
      {canRender ? (
        <Image
          src={src}
          alt={alt}
          fill
          unoptimized
          sizes={compact ? "128px" : "(max-width: 640px) 100vw, 208px"}
          className="object-cover"
          onError={() => setFailedSrc(src)}
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-[color:var(--text-secondary)]">
          <FilmSlate size={24} aria-hidden="true" />
        </div>
      )}
    </div>
  );
}

export function ConverterCard() {
  const converter = useConverter();
  const { user } = useAuth();
  const shouldReduceMotion = useReducedMotion();
  const inputRef = useRef<HTMLInputElement | null>(null);

  const safeAmbientUrl = isSafeHttpsUrl(converter.ambientThumbnailUrl)
    ? converter.ambientThumbnailUrl
    : null;

  const isBusy =
    converter.state === "fetching" || converter.state === "converting";

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void converter.fetchMetadata();
  };

  const handlePaste = async () => {
    try {
      if (!navigator.clipboard?.readText) {
        toast.error(id.converter.pasteUnavailable);
        inputRef.current?.focus();
        return;
      }
      const text = await navigator.clipboard.readText();
      if (text.trim()) {
        converter.setUrl(text.trim());
      } else {
        inputRef.current?.focus();
      }
    } catch (error) {
      if (error instanceof DOMException || error instanceof TypeError) {
        toast.error(id.converter.pasteUnavailable);
        inputRef.current?.focus();
        return;
      }
      throw error;
    }
  };

  const stageLabels: Record<string, string> = id.converter.stages;
  const activeStageLabel =
    converter.job?.stage && Object.prototype.hasOwnProperty.call(stageLabels, converter.job.stage)
      ? stageLabels[converter.job.stage]
      : id.converter.stages.queued;

  const progressPct = Math.max(0, Math.min(100, Math.round(converter.job?.progressPct ?? 0)));

  return (
    <div className="relative mx-auto w-full max-w-[780px] min-w-0">
      <AnimatePresence>
        {safeAmbientUrl ? (
          <motion.div
            key={safeAmbientUrl}
            aria-hidden="true"
            initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0 }}
            transition={{ duration: shouldReduceMotion ? 0 : 0.45 }}
            className="pointer-events-none absolute -inset-x-4 -inset-y-5 -z-10 overflow-hidden rounded-[32px] sm:-inset-x-8 sm:-inset-y-6"
          >
            <Image
              src={safeAmbientUrl}
              alt=""
              fill
              unoptimized
              sizes="840px"
              className="ambient-media-wash scale-110 object-cover"
            />
          </motion.div>
        ) : null}
      </AnimatePresence>

      <GlassCard layer={2} as="section" className="relative z-10 p-4 sm:p-6 md:p-7">
        <PlatformTabs
          value={converter.platform}
          onValueChange={converter.selectPlatform}
          items={PLATFORM_TAB_ITEMS}
          ariaLabel={id.converter.platformTabsLabel}
        />

        {converter.platform === "instagram_story" ? (
          <div className="mt-3 flex items-start gap-2 rounded-[10px] border border-[color:var(--status-warning-fg)]/25 bg-[color:var(--status-warning-bg)] px-3 py-2 text-xs leading-relaxed font-medium text-[color:var(--status-warning-fg)]">
            <WarningCircle size={15} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>{id.converter.betaNotice}</span>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-end">
          <TextInput
            ref={inputRef}
            label={id.converter.urlLabel}
            hideLabel
            mono
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder={id.converter.urlPlaceholder}
            value={converter.url}
            onChange={(event) => converter.setUrl(event.target.value)}
            disabled={isBusy}
            leadingIcon={<LinkSimple size={16} />}
            trailingElement={
              converter.url.length > 0 ? (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => converter.setUrl("")}
                  aria-label={id.converter.clearButton}
                  className="-mr-2 inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-[10px] text-[color:var(--text-secondary)] transition-colors hover:bg-[color:var(--surface-subtle)] hover:text-[color:var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <X size={16} weight="bold" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handlePaste()}
                  className="-mr-1.5 inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-[10px] px-2.5 text-xs font-semibold text-[color:var(--text-primary)] transition-colors hover:bg-[color:var(--surface-subtle)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <ClipboardText size={15} aria-hidden="true" />
                  <span>{id.converter.pasteButton}</span>
                </button>
              )
            }
          />

          <Button
            type="submit"
            variant="primary"
            size="md"
            isLoading={converter.state === "fetching"}
            disabled={isBusy || converter.url.trim().length === 0}
            className="w-full sm:w-auto"
          >
            {id.converter.fetchButton}
          </Button>
        </form>

        <div className="mt-5 min-w-0">
          <AnimatePresence mode="wait">
            {converter.state === "empty" ? (
              <motion.div
                key="empty"
                initial={shouldReduceMotion ? undefined : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={shouldReduceMotion ? undefined : { opacity: 0, y: -4 }}
                transition={{ duration: shouldReduceMotion ? 0 : 0.18 }}
                className="rounded-[14px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] px-4 py-4"
              >
                <p className="text-sm leading-relaxed text-[color:var(--text-secondary)]">
                  {id.converter.states.emptyHint}
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[color:var(--text-secondary)]">
                  <span>{id.converter.examplePrefix}</span>
                  <button
                    type="button"
                    onClick={() => converter.setUrl(PLATFORM_EXAMPLES[converter.platform])}
                    className="inline-flex min-h-11 max-w-full cursor-pointer items-center truncate rounded px-1.5 text-left font-mono text-[12px] text-[color:var(--accent-text)] underline-offset-4 hover:underline"
                  >
                    {PLATFORM_EXAMPLES[converter.platform]}
                  </button>
                </div>
              </motion.div>
            ) : null}

            {converter.state === "fetching" ? (
              <motion.div
                key="fetching"
                initial={shouldReduceMotion ? undefined : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={shouldReduceMotion ? undefined : { opacity: 0, y: -4 }}
                transition={{ duration: shouldReduceMotion ? 0 : 0.18 }}
                aria-busy="true"
                className="rounded-[14px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] p-4 sm:p-5"
              >
                <div className="flex flex-col gap-4 sm:flex-row">
                  <div className="aspect-video w-full shrink-0 animate-pulse rounded-[12px] bg-[color:var(--surface-subtle)] motion-reduce:animate-none sm:w-52" />
                  <div className="min-w-0 flex-1 space-y-3">
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-[color:var(--text-primary)]">
                        {id.converter.states.fetchingTitle}
                      </p>
                      <p className="text-xs text-[color:var(--text-secondary)]">
                        {id.converter.states.fetchingDetail}
                      </p>
                    </div>
                    <div className="h-4 w-3/4 animate-pulse rounded bg-[color:var(--surface-subtle)] motion-reduce:animate-none" />
                    <div className="h-4 w-1/2 animate-pulse rounded bg-[color:var(--surface-subtle)] motion-reduce:animate-none" />
                    <div className="h-11 w-full animate-pulse rounded-[10px] bg-[color:var(--surface-subtle)] motion-reduce:animate-none" />
                  </div>
                </div>
              </motion.div>
            ) : null}

            {converter.state === "ready" && converter.metadata ? (
              <motion.div
                key="ready"
                initial={shouldReduceMotion ? undefined : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={shouldReduceMotion ? undefined : { opacity: 0, y: -4 }}
                transition={{ duration: shouldReduceMotion ? 0 : 0.2 }}
                className="space-y-4 rounded-[14px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] p-4 sm:p-5"
              >
                <div className="flex flex-col gap-4 sm:flex-row">
                  <MediaThumbnail
                    src={converter.metadata.thumbnailUrl}
                    alt={converter.metadata.title}
                  />
                  <div className="min-w-0 flex-1 space-y-2">
                    <h2 className="line-clamp-2 text-base font-bold leading-snug tracking-[-0.015em] text-[color:var(--text-primary)]">
                      {converter.metadata.title}
                    </h2>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[color:var(--text-secondary)]">
                      {converter.metadata.author ? (
                        <span className="inline-flex min-w-0 items-center gap-1.5">
                          <UserCircle size={14} aria-hidden="true" className="shrink-0" />
                          <span className="truncate">{converter.metadata.author}</span>
                        </span>
                      ) : null}
                      {converter.metadata.durationSec !== null ? (
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                          <Clock size={14} aria-hidden="true" className="shrink-0" />
                          <span>{formatDuration(converter.metadata.durationSec)}</span>
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 border-t border-[color:var(--border-subtle)] pt-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <span className="block text-xs font-semibold text-[color:var(--text-secondary)]">
                      {id.converter.states.readyFormatLabel}
                    </span>
                    <div
                      role="group"
                      aria-label={id.converter.states.readyFormatLabel}
                      className="flex flex-wrap gap-1.5"
                    >
                      {converter.availableFormats.map((format) => {
                        const isSelected = converter.selectedFormat === format;
                        return (
                          <button
                            key={format}
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => converter.setSelectedFormat(format)}
                            className={cn(
                              "inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border px-3 text-xs font-semibold whitespace-nowrap transition-colors",
                              isSelected
                                ? "border-[color:var(--accent-primary)] bg-[color:var(--surface-subtle)] text-[color:var(--accent-text)]"
                                : "border-[color:var(--border-control)] bg-[color:var(--surface-solid)] text-[color:var(--text-primary)] hover:bg-[color:var(--surface-subtle)]"
                            )}
                          >
                            <FormatIcon format={format} />
                            <span>{id.converter.formats[format]}</span>
                          </button>
                        );
                      })}
                    </div>
                    {converter.metadata.platform === "tiktok" &&
                    converter.selectedFormat === "mp4" ? (
                      <p className="text-xs text-[color:var(--text-secondary)]">
                        {id.converter.formats.noWatermark}
                      </p>
                    ) : null}
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="converter-quality-select"
                      className="block text-xs font-semibold text-[color:var(--text-secondary)]"
                    >
                      {id.converter.states.readyQualityLabel}
                    </label>
                    <Select.Root
                      value={converter.selectedQuality}
                      onValueChange={converter.setSelectedQuality}
                    >
                      <Select.Trigger
                        id="converter-quality-select"
                        className="inline-flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-[10px] border border-[color:var(--border-control)] bg-[color:var(--surface-solid)] px-3 text-sm font-medium text-[color:var(--text-primary)] transition-colors hover:bg-[color:var(--surface-subtle)]"
                      >
                        <Select.Value />
                        <Select.Icon>
                          <CaretDown size={16} aria-hidden="true" className="shrink-0 text-[color:var(--text-secondary)]" />
                        </Select.Icon>
                      </Select.Trigger>
                      <Select.Portal>
                        <Select.Content
                          position="popper"
                          sideOffset={6}
                          className="z-50 max-h-60 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-[12px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] shadow-[0_14px_32px_-12px_rgba(15,17,22,0.28)]"
                        >
                          <Select.Viewport className="p-1">
                            {converter.qualityOptions.map((option) => (
                              <Select.Item
                                key={option.quality}
                                value={option.quality}
                                className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-[8px] px-3 text-sm text-[color:var(--text-primary)] outline-none data-[highlighted]:bg-[color:var(--surface-subtle)]"
                              >
                                <Select.ItemText>{option.label}</Select.ItemText>
                                <span className="inline-flex items-center gap-2 font-mono text-xs tabular-nums text-[color:var(--text-secondary)]">
                                  {option.estSizeBytes > 0
                                    ? formatBytes(option.estSizeBytes)
                                    : null}
                                  <Select.ItemIndicator>
                                    <Check size={14} weight="bold" aria-hidden="true" className="text-[color:var(--accent-text)]" />
                                  </Select.ItemIndicator>
                                </span>
                              </Select.Item>
                            ))}
                          </Select.Viewport>
                        </Select.Content>
                      </Select.Portal>
                    </Select.Root>

                    {converter.selectedOption &&
                    converter.selectedOption.estSizeBytes > 0 ? (
                      <p className="text-xs text-[color:var(--text-secondary)]">
                        {id.converter.states.readyEstimatedSize}:{" "}
                        <span className="font-mono tabular-nums text-[color:var(--text-primary)]">
                          {formatBytes(converter.selectedOption.estSizeBytes)}
                        </span>
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="flex flex-col gap-2 pt-1 sm:flex-row">
                  <Button
                    type="button"
                    variant="primary"
                    size="lg"
                    leadingIcon={<DownloadSimple size={18} weight="bold" />}
                    onClick={() => void converter.startConversion()}
                    className="w-full sm:flex-1"
                  >
                    {id.converter.convertButton}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="lg"
                    onClick={converter.resetToEmpty}
                    className="w-full sm:w-auto"
                  >
                    {id.converter.changeUrlButton}
                  </Button>
                </div>
              </motion.div>
            ) : null}

            {converter.state === "converting" && converter.job ? (
              <motion.div
                key="converting"
                initial={shouldReduceMotion ? undefined : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={shouldReduceMotion ? undefined : { opacity: 0, y: -4 }}
                transition={{ duration: shouldReduceMotion ? 0 : 0.2 }}
                className="space-y-4 rounded-[14px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] p-4 sm:p-5"
              >
                <div className="flex items-start gap-3">
                  <MediaThumbnail
                    src={converter.job.thumbnailUrl}
                    alt={converter.job.title ?? id.converter.states.convertingTitle}
                    compact
                  />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <StatusBadge
                      status={converter.job.status}
                      label={id.status.jobs[converter.job.status]}
                    />
                    <p className="line-clamp-2 text-sm font-semibold text-[color:var(--text-primary)]">
                      {converter.job.title ?? id.converter.states.convertingTitle}
                    </p>
                    <p className="text-xs text-[color:var(--text-secondary)]">
                      {id.converter.formats[converter.job.outputFormat]} ·{" "}
                      <span className="font-mono">{converter.job.quality}</span>
                    </p>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <span className="text-[color:var(--text-secondary)]">
                      {activeStageLabel}
                    </span>
                    <span className="font-mono text-sm font-semibold tabular-nums text-[color:var(--text-primary)]">
                      {progressPct}%
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={id.converter.states.convertingTitle}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={progressPct}
                    className="h-2.5 w-full overflow-hidden rounded-full bg-[color:var(--surface-subtle)]"
                  >
                    <div
                      style={{ width: `${progressPct}%` }}
                      className="h-full rounded-full bg-[color:var(--accent-primary)] transition-[width] duration-300 ease-out motion-reduce:transition-none"
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-xs text-[color:var(--text-secondary)]">
                    {id.converter.states.convertingCancelHint}
                  </p>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    isLoading={converter.isCancelling}
                    onClick={() => void converter.cancelConversion()}
                  >
                    {id.converter.cancelButton}
                  </Button>
                </div>
              </motion.div>
            ) : null}

            {converter.state === "done" && converter.job ? (
              <motion.div
                key="done"
                initial={shouldReduceMotion ? undefined : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={shouldReduceMotion ? undefined : { opacity: 0, y: -4 }}
                transition={{ duration: shouldReduceMotion ? 0 : 0.2 }}
                className="space-y-4 rounded-[14px] border border-[color:var(--status-success-fg)]/30 bg-[color:var(--surface-solid)] p-4 sm:p-5"
              >
                <div className="flex items-start gap-3">
                  <MediaThumbnail
                    src={converter.job.thumbnailUrl}
                    alt={converter.job.title ?? id.converter.states.completedTitle}
                    compact
                  />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <StatusBadge status="completed" label={id.converter.states.completedTitle} />
                    <p className="line-clamp-2 text-sm font-semibold text-[color:var(--text-primary)]">
                      {converter.job.title ?? id.converter.states.completedTitle}
                    </p>
                    <p className="text-xs text-[color:var(--text-secondary)]">
                      {id.converter.formats[converter.job.outputFormat]} ·{" "}
                      <span className="font-mono">{converter.job.quality}</span>
                      {converter.job.fileSizeBytes !== null ? (
                        <>
                          {" "}
                          ·{" "}
                          <span className="font-mono tabular-nums">
                            {formatBytes(converter.job.fileSizeBytes)}
                          </span>
                        </>
                      ) : null}
                    </p>
                  </div>
                </div>

                <p className="rounded-[10px] bg-[color:var(--status-success-bg)] px-3 py-2 text-xs leading-relaxed font-medium text-[color:var(--status-success-fg)]">
                  {converter.job.remainingMinutes !== null
                    ? id.converter.states.completedTtlNotice(
                        Math.max(1, converter.job.remainingMinutes)
                      )
                    : id.converter.states.completedTtlFallback}
                </p>

                <div className="flex flex-col gap-2 sm:flex-row">
                  {converter.job.downloadUrl ? (
                    <a
                      href={converter.job.downloadUrl}
                      className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-[12px] bg-[color:var(--accent-cta)] px-6 text-[15px] font-semibold text-white transition-colors hover:bg-[color:var(--accent-cta-hover)] sm:flex-1"
                    >
                      <DownloadSimple size={18} weight="bold" aria-hidden="true" />
                      <span>{id.converter.downloadButton}</span>
                    </a>
                  ) : null}
                  <Button
                    type="button"
                    variant="secondary"
                    size="lg"
                    onClick={converter.resetToEmpty}
                    className="w-full sm:w-auto"
                  >
                    {id.converter.newConversionButton}
                  </Button>
                </div>
              </motion.div>
            ) : null}

            {converter.state === "error" ? (
              <motion.div
                key="error"
                initial={shouldReduceMotion ? undefined : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={shouldReduceMotion ? undefined : { opacity: 0, y: -4 }}
                transition={{ duration: shouldReduceMotion ? 0 : 0.18 }}
                role="alert"
                className={cn(
                  "space-y-3 rounded-[14px] border p-4",
                  converter.errorKind === "error"
                    ? "border-[color:var(--status-error-fg)]/35 bg-[color:var(--status-error-bg)] text-[color:var(--status-error-fg)]"
                    : "border-[color:var(--status-warning-fg)]/35 bg-[color:var(--status-warning-bg)] text-[color:var(--status-warning-fg)]"
                )}
              >
                <div className="flex items-start gap-2.5">
                  <WarningCircle size={18} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-semibold">
                      {converter.errorKind === "cancelled"
                        ? id.converter.states.cancelledTitle
                        : converter.errorKind === "expired"
                          ? id.converter.states.expiredTitle
                          : id.converter.states.errorTitle}
                    </p>
                    <p className="text-xs leading-relaxed break-words">
                      {converter.errorMessage ?? id.errors.INTERNAL_ERROR}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    leadingIcon={<ArrowCounterClockwise size={15} weight="bold" />}
                    onClick={converter.retryLastAction}
                  >
                    {id.converter.retryButton}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={converter.resetToEmpty}
                    className="text-current hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    {id.converter.changeUrlButton}
                  </Button>
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>

        {!user ? (
          <p className="mt-4 text-center text-xs leading-relaxed text-[color:var(--text-secondary)]">
            {id.hero.guestNote}{" "}
            <Link
              href="/login"
              className="font-semibold text-[color:var(--accent-text)] underline-offset-4 hover:underline"
            >
              {id.nav.login}
            </Link>
          </p>
        ) : null}
      </GlassCard>
    </div>
  );
}
