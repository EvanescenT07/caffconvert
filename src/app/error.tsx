"use client";

import Link from "next/link";
import { Button } from "@/design-system/components/Button";
import { id } from "@/lib/i18n/id";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto flex max-w-[600px] flex-col items-center px-4 py-20 text-center sm:px-6 sm:py-28">
      <div
        role="alert"
        className="w-full rounded-[16px] border border-[color:var(--status-error-fg)]/30 bg-[color:var(--surface-solid)] p-8"
      >
        <h1 className="text-xl font-bold tracking-[-0.02em] text-[color:var(--text-primary)] sm:text-2xl">
          {id.errorPage.title}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[color:var(--text-secondary)]">
          {id.errorPage.description}
        </p>
        <div className="mt-6 flex flex-col justify-center gap-2.5 sm:flex-row">
          <Button type="button" variant="primary" size="md" onClick={reset}>
            {id.errorPage.retry}
          </Button>
          <Link
            href="/"
            className="inline-flex min-h-11 items-center justify-center rounded-[12px] border border-[color:var(--border-control)] bg-[color:var(--surface-solid)] px-5 text-sm font-semibold text-[color:var(--text-primary)] transition-colors hover:bg-[color:var(--surface-subtle)]"
          >
            {id.errorPage.home}
          </Link>
        </div>
      </div>
    </div>
  );
}
