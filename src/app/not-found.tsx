import Link from "next/link";
import { id } from "@/lib/i18n/id";

export default function NotFound() {
  return (
    <div className="mx-auto flex max-w-[600px] flex-col items-center px-4 py-20 text-center sm:px-6 sm:py-28">
      <div className="w-full rounded-[16px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] p-8">
        <p className="font-mono text-4xl font-bold tabular-nums text-[color:var(--accent-text)]">
          {id.notFound.code}
        </p>
        <h1 className="mt-3 text-xl font-bold tracking-[-0.02em] text-[color:var(--text-primary)] sm:text-2xl">
          {id.notFound.title}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[color:var(--text-secondary)]">
          {id.notFound.description}
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex min-h-11 items-center justify-center rounded-[12px] bg-[color:var(--accent-cta)] px-5 text-sm font-semibold text-white transition-colors hover:bg-[color:var(--accent-cta-hover)]"
        >
          {id.notFound.action}
        </Link>
      </div>
    </div>
  );
}
