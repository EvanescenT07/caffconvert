import type { Metadata } from "next";
import type { ReactNode } from "react";
import "../design-system/theme.css";
import { fontVariables } from "@/design-system/typography";
import { Footer } from "@/features/layout/Footer";
import { Navbar } from "@/features/layout/Navbar";
import { PageTransition } from "@/features/layout/PageTransition";
import { Providers } from "@/features/layout/Providers";
import { id } from "@/lib/i18n/id";

export const metadata: Metadata = {
  title: {
    default: `${id.brand.name}: ${id.hero.title}`,
    template: `%s | ${id.brand.name}`,
  },
  description: id.brand.tagline,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id" className={fontVariables} suppressHydrationWarning>
      <body className="flex min-h-dvh flex-col bg-[color:var(--bg-canvas)] text-[color:var(--text-primary)]">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-[10px] focus:border focus:border-[color:var(--accent-primary)] focus:bg-[color:var(--surface-solid)] focus:px-4 focus:text-sm focus:font-semibold focus:text-[color:var(--text-primary)] focus:shadow-lg"
        >
          {id.nav.skipToContent}
        </a>
        <Providers>
          <Navbar />
          <main id="main-content" tabIndex={-1} className="flex-1 overflow-x-clip">
            <PageTransition>{children}</PageTransition>
          </main>
          <Footer />
        </Providers>
      </body>
    </html>
  );
}
