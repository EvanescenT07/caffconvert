import type { Metadata } from "next";
import { WarningCircle } from "@phosphor-icons/react/ssr";
import { MotionReveal } from "@/design-system/components/MotionReveal";
import { getDb, isDatabaseConfigured } from "@/lib/db";
import { id } from "@/lib/i18n/id";
import { logger } from "@/lib/logger";
import type { ChangelogEntryDto } from "@/lib/types/domain";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: id.nav.changelog,
  description: id.changelog.subtitle,
};

const PUBLISHED_DATE_FORMATTER = new Intl.DateTimeFormat("id-ID", {
  day: "2-digit",
  month: "long",
  year: "numeric",
});

type ChangelogLoadResult =
  | { kind: "unconfigured" }
  | { kind: "error" }
  | { kind: "ready"; entries: ChangelogEntryDto[] };

async function loadChangelogEntries(): Promise<ChangelogLoadResult> {
  if (!isDatabaseConfigured()) {
    return { kind: "unconfigured" };
  }

  try {
    const db = getDb();
    const rows = await db.changelogEntry.findMany({
      select: {
        id: true,
        version: true,
        title: true,
        summary: true,
        publishedAt: true,
      },
      orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
    });

    return {
      kind: "ready",
      entries: rows.map((row) => ({
        id: row.id,
        version: row.version,
        title: row.title,
        summary: row.summary,
        publishedAt: row.publishedAt.toISOString(),
      })),
    };
  } catch (error) {
    logger.error("Failed loading changelog entries", undefined, error);
    return { kind: "error" };
  }
}

function formatPublishedDate(iso: string): string {
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) {
    return "-";
  }
  return PUBLISHED_DATE_FORMATTER.format(new Date(timestamp));
}

export default async function ChangelogPage() {
  const result = await loadChangelogEntries();

  return (
    <div className="mx-auto max-w-[820px] px-4 py-10 sm:px-6 sm:py-14">
      <div className="mb-10 space-y-2">
        <h1 className="text-[clamp(1.625rem,3.4vw,2.125rem)] font-bold tracking-[-0.025em] text-[color:var(--text-primary)]">
          {id.changelog.title}
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-[color:var(--text-secondary)] sm:text-[15px]">
          {id.changelog.subtitle}
        </p>
      </div>

      {result.kind === "unconfigured" ? (
        <section className="rounded-[14px] border border-[color:var(--status-warning-fg)]/30 bg-[color:var(--status-warning-bg)] p-6 text-[color:var(--status-warning-fg)]">
          <div className="flex items-start gap-3">
            <WarningCircle size={20} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <div className="space-y-1">
              <h2 className="text-base font-bold">{id.changelog.unavailableTitle}</h2>
              <p className="text-sm leading-relaxed">{id.changelog.unavailableDescription}</p>
            </div>
          </div>
        </section>
      ) : result.kind === "error" ? (
        <section
          role="alert"
          className="rounded-[14px] border border-[color:var(--status-error-fg)]/30 bg-[color:var(--status-error-bg)] p-6 text-[color:var(--status-error-fg)]"
        >
          <div className="flex items-start gap-3">
            <WarningCircle size={20} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
            <div className="space-y-1">
              <h2 className="text-base font-bold">{id.changelog.unavailableTitle}</h2>
              <p className="text-sm leading-relaxed">{id.changelog.unavailableDescription}</p>
            </div>
          </div>
        </section>
      ) : result.entries.length === 0 ? (
        <section className="rounded-[14px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] p-8 text-center">
          <h2 className="text-base font-bold text-[color:var(--text-primary)]">
            {id.changelog.emptyTitle}
          </h2>
          <p className="mt-1.5 text-sm text-[color:var(--text-secondary)]">
            {id.changelog.emptyDescription}
          </p>
        </section>
      ) : (
        <ol className="relative space-y-6 border-l border-[color:var(--border-subtle)] pl-6 sm:pl-8">
          {result.entries.map((entry, index) => (
            <li key={entry.id} className="relative">
              <span
                aria-hidden="true"
                className="absolute top-6 -left-[29px] h-2.5 w-2.5 rounded-full border-2 border-[color:var(--accent-primary)] bg-[color:var(--surface-solid)] sm:-left-[37px]"
              />
              <MotionReveal delay={Math.min(index, 5) * 0.045} y={12}>
                <article className="rounded-[14px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] p-5 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold tabular-nums text-[color:var(--accent-text)]">
                      {/^v/i.test(entry.version) ? entry.version : `v${entry.version}`}
                    </span>
                    <time
                      dateTime={entry.publishedAt}
                      className="font-mono text-xs tabular-nums text-[color:var(--text-secondary)]"
                    >
                      {formatPublishedDate(entry.publishedAt)}
                    </time>
                  </div>
                  <h2 className="mt-2 text-base font-bold tracking-[-0.015em] text-[color:var(--text-primary)] sm:text-lg">
                    {entry.title}
                  </h2>
                  <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-[color:var(--text-secondary)]">
                    {entry.summary}
                  </p>
                </article>
              </MotionReveal>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
