"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { List, SignOut, X } from "@phosphor-icons/react";
import { motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { BrandMark } from "@/design-system/components/BrandMark";
import { GlassCard } from "@/design-system/components/GlassCard";
import { ThemeSwitch } from "@/design-system/components/ThemeSwitch";
import { useAuth } from "@/features/auth/AuthContext";
import { UserMenu } from "@/features/auth/UserMenu";
import { id } from "@/lib/i18n/id";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/", label: id.nav.home },
  { href: "/history", label: id.nav.history },
  { href: "/changelog", label: id.nav.changelog },
] as const;

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useAuth();
  const shouldReduceMotion = useReducedMotion();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  const handleMobileLogout = async () => {
    setIsMobileMenuOpen(false);
    await logout();
    router.push("/");
    router.refresh();
  };

  return (
    <GlassCard
      layer={1}
      as="header"
      className="sticky top-0 z-40 w-full border-x-0 border-t-0"
    >
      <div className="mx-auto flex h-16 max-w-[1040px] items-center justify-between gap-3 px-4 sm:px-6">
        <Link
          href="/"
          className="inline-flex min-h-11 shrink-0 items-center rounded-[10px] pr-2"
        >
          <BrandMark />
        </Link>

        <nav
          aria-label={id.footer.linksTitle}
          className="hidden items-center gap-1 md:flex"
        >
          {NAV_ITEMS.map((item) => {
            const isActive =
              item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "relative inline-flex min-h-11 items-center rounded-[10px] px-3 text-sm font-semibold whitespace-nowrap transition-colors",
                  isActive
                    ? "text-[color:var(--accent-text)]"
                    : "text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-subtle)] hover:text-[color:var(--text-primary)]"
                )}
              >
                {item.label}
                {isActive ? (
                  <motion.span
                    layoutId="navbar-active-indicator"
                    aria-hidden="true"
                    transition={
                      shouldReduceMotion
                        ? { duration: 0.01 }
                        : { type: "spring", stiffness: 420, damping: 34 }
                    }
                    className="pointer-events-none absolute inset-x-3 bottom-1 h-0.5 rounded-full bg-[color:var(--accent-primary)]"
                  />
                ) : null}
              </Link>
            );
          })}
        </nav>

        <div className="hidden items-center gap-2 md:flex">
          <ThemeSwitch
            ariaLabel={id.nav.toggleTheme}
            switchToLightLabel={id.nav.switchToLight}
            switchToDarkLabel={id.nav.switchToDark}
          />
          <UserMenu />
        </div>

        <div className="flex items-center gap-1.5 md:hidden">
          <ThemeSwitch
            ariaLabel={id.nav.toggleTheme}
            switchToLightLabel={id.nav.switchToLight}
            switchToDarkLabel={id.nav.switchToDark}
          />

          <Dialog.Root open={isMobileMenuOpen} onOpenChange={setIsMobileMenuOpen}>
            <Dialog.Trigger asChild>
              <button
                type="button"
                aria-label={id.nav.mobileMenuOpen}
                className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-[10px] border border-[color:var(--border-control)] bg-[color:var(--surface-solid)] px-3 text-sm font-semibold text-[color:var(--text-primary)] transition-colors hover:bg-[color:var(--surface-subtle)]"
              >
                <List size={18} weight="bold" aria-hidden="true" />
                <span>Menu</span>
              </button>
            </Dialog.Trigger>

            <Dialog.Portal>
              <Dialog.Overlay className="cc-overlay fixed inset-0 z-50 bg-black/45" />
              <Dialog.Content className="cc-drawer-right fixed inset-y-0 right-0 z-50 flex w-[min(320px,100vw)] flex-col border-l border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] p-5 shadow-[-12px_0_32px_rgba(0,0,0,0.22)] focus:outline-none">
                <div className="flex items-center justify-between border-b border-[color:var(--border-subtle)] pb-4">
                  <Dialog.Title className="text-base font-bold text-[color:var(--text-primary)]">
                    {id.brand.name}
                  </Dialog.Title>
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      aria-label={id.nav.mobileMenuClose}
                      className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-[10px] border border-[color:var(--border-control)] bg-[color:var(--surface-solid)] text-[color:var(--text-primary)] hover:bg-[color:var(--surface-subtle)]"
                    >
                      <X size={18} weight="bold" aria-hidden="true" />
                    </button>
                  </Dialog.Close>
                </div>

                <Dialog.Description className="sr-only">
                  {id.brand.tagline}
                </Dialog.Description>

                <nav aria-label={id.footer.linksTitle} className="mt-4 flex flex-col gap-1">
                  {NAV_ITEMS.map((item) => {
                    const isActive =
                      item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        onClick={() => setIsMobileMenuOpen(false)}
                        aria-current={isActive ? "page" : undefined}
                        className={cn(
                          "flex min-h-11 items-center rounded-[10px] px-3 text-[15px] font-semibold transition-colors",
                          isActive
                            ? "bg-[color:var(--surface-subtle)] text-[color:var(--accent-text)]"
                            : "text-[color:var(--text-primary)] hover:bg-[color:var(--surface-subtle)]"
                        )}
                      >
                        {item.label}
                      </Link>
                    );
                  })}
                </nav>

                <div className="mt-auto border-t border-[color:var(--border-subtle)] pt-4">
                  {user ? (
                    <div className="space-y-3">
                      <div className="rounded-[12px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-subtle)] px-3 py-2.5">
                        {user.name ? (
                          <p className="truncate text-sm font-semibold text-[color:var(--text-primary)]">
                            {user.name}
                          </p>
                        ) : null}
                        <p className="truncate font-mono text-xs text-[color:var(--text-secondary)]">
                          {user.email}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleMobileLogout()}
                        className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-[12px] border border-[color:var(--status-error-fg)]/35 bg-[color:var(--status-error-bg)] px-4 text-sm font-semibold text-[color:var(--status-error-fg)]"
                      >
                        <SignOut size={16} aria-hidden="true" />
                        <span>{id.nav.logout}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      <Link
                        href="/login"
                        onClick={() => setIsMobileMenuOpen(false)}
                        className="flex min-h-11 items-center justify-center rounded-[12px] bg-[color:var(--accent-cta)] px-4 text-sm font-semibold text-white hover:bg-[color:var(--accent-cta-hover)]"
                      >
                        {id.nav.login}
                      </Link>
                      <Link
                        href="/register"
                        onClick={() => setIsMobileMenuOpen(false)}
                        className="flex min-h-11 items-center justify-center rounded-[12px] border border-[color:var(--border-control)] bg-[color:var(--surface-solid)] px-4 text-sm font-semibold text-[color:var(--text-primary)] hover:bg-[color:var(--surface-subtle)]"
                      >
                        {id.nav.register}
                      </Link>
                    </div>
                  )}
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </div>
      </div>
    </GlassCard>
  );
}
