import Link from "next/link";
import { BrandMark } from "@/design-system/components/BrandMark";
import { id } from "@/lib/i18n/id";
import { PlatformHealthWidget } from "./PlatformHealthWidget";

export function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className="border-t border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)]">
      <div className="mx-auto grid max-w-[1040px] grid-cols-1 gap-10 px-4 py-12 sm:px-6 md:grid-cols-[1.4fr_0.8fr_1fr]">
        <div className="space-y-3">
          <Link href="/" className="inline-flex min-h-11 items-center">
            <BrandMark />
          </Link>
          <p className="max-w-sm text-sm leading-relaxed text-[color:var(--text-secondary)]">
            {id.footer.description}
          </p>
          <p className="text-xs text-[color:var(--text-secondary)]">
            {id.footer.retentionNote}
          </p>
        </div>

        <div className="space-y-3">
          <h2 className="text-xs font-semibold tracking-[0.04em] uppercase text-[color:var(--text-secondary)]">
            {id.footer.linksTitle}
          </h2>
          <ul className="flex flex-col gap-1">
            <li>
              <Link
                href="/"
                className="inline-flex min-h-11 items-center text-sm font-medium text-[color:var(--text-primary)] underline-offset-4 hover:underline"
              >
                {id.nav.home}
              </Link>
            </li>
            <li>
              <Link
                href="/history"
                className="inline-flex min-h-11 items-center text-sm font-medium text-[color:var(--text-primary)] underline-offset-4 hover:underline"
              >
                {id.nav.history}
              </Link>
            </li>
            <li>
              <Link
                href="/changelog"
                className="inline-flex min-h-11 items-center text-sm font-medium text-[color:var(--text-primary)] underline-offset-4 hover:underline"
              >
                {id.nav.changelog}
              </Link>
            </li>
            <li>
              <Link
                href="/login"
                className="inline-flex min-h-11 items-center text-sm font-medium text-[color:var(--text-primary)] underline-offset-4 hover:underline"
              >
                {id.nav.login}
              </Link>
            </li>
            <li>
              <Link
                href="/register"
                className="inline-flex min-h-11 items-center text-sm font-medium text-[color:var(--text-primary)] underline-offset-4 hover:underline"
              >
                {id.nav.register}
              </Link>
            </li>
          </ul>
        </div>

        <div className="space-y-3">
          <h2 className="text-xs font-semibold tracking-[0.04em] uppercase text-[color:var(--text-secondary)]">
            {id.footer.statusTitle}
          </h2>
          <PlatformHealthWidget />
        </div>
      </div>

      <div className="border-t border-[color:var(--border-subtle)]">
        <div className="mx-auto max-w-[1040px] px-4 py-4 text-xs text-[color:var(--text-secondary)] sm:px-6">
          {id.footer.copyright(year)}
        </div>
      </div>
    </footer>
  );
}
