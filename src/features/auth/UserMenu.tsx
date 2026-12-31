"use client";

import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { CaretDown, ClockCounterClockwise, Note, SignOut } from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { id } from "@/lib/i18n/id";
import { cn } from "@/lib/utils";
import { useAuth } from "./AuthContext";

function getUserInitial(name: string | null, email: string): string {
  const source = name?.trim() || email.trim();
  return source ? source.charAt(0).toUpperCase() : "U";
}

export function UserMenu({ className }: { className?: string }) {
  const { user, isLoading, logout } = useAuth();
  const router = useRouter();
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  if (isLoading) {
    return (
      <div
        aria-hidden="true"
        className={cn(
          "h-11 w-24 shrink-0 animate-pulse rounded-[12px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-subtle)] motion-reduce:animate-none",
          className
        )}
      />
    );
  }

  if (!user) {
    return (
      <div className={cn("inline-flex shrink-0 items-center gap-2", className)}>
        <Link
          href="/login"
          className="inline-flex min-h-11 items-center justify-center rounded-[10px] px-3 text-sm font-semibold whitespace-nowrap text-[color:var(--text-primary)] transition-colors hover:bg-[color:var(--surface-subtle)]"
        >
          {id.nav.login}
        </Link>
        <Link
          href="/register"
          className="inline-flex min-h-11 items-center justify-center rounded-[10px] border border-[color:var(--border-control)] bg-[color:var(--surface-solid)] px-3.5 text-sm font-semibold whitespace-nowrap text-[color:var(--text-primary)] transition-colors hover:bg-[color:var(--surface-subtle)]"
        >
          {id.nav.register}
        </Link>
      </div>
    );
  }

  const initial = getUserInitial(user.name, user.email);

  const handleLogout = async () => {
    setIsLoggingOut(true);
    try {
      await logout();
      router.push("/");
      router.refresh();
    } finally {
      setIsLoggingOut(false);
    }
  };

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label={id.nav.openAccountMenu}
          className={cn(
            "inline-flex min-h-11 max-w-[200px] shrink-0 cursor-pointer items-center gap-2 rounded-full border border-[color:var(--border-control)] bg-[color:var(--surface-solid)] py-1 pr-3 pl-1.5 text-sm font-medium text-[color:var(--text-primary)] transition-colors hover:bg-[color:var(--surface-subtle)]",
            className
          )}
        >
          <span
            aria-hidden="true"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[color:var(--accent-cta)] text-xs font-bold text-white"
          >
            {initial}
          </span>
          <span className="truncate">{user.name?.trim() || user.email}</span>
          <CaretDown size={14} weight="bold" aria-hidden="true" className="shrink-0 text-[color:var(--text-secondary)]" />
        </button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={8}
          className="cc-popover z-50 min-w-[240px] max-w-[280px] rounded-[14px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] p-1.5 text-[color:var(--text-primary)] shadow-[0_14px_32px_-12px_rgba(15,17,22,0.28)]"
        >
          <div className="border-b border-[color:var(--border-subtle)] px-3 py-2.5">
            {user.name ? (
              <p className="truncate text-sm font-semibold text-[color:var(--text-primary)]">
                {user.name}
              </p>
            ) : null}
            <p className="truncate font-mono text-xs text-[color:var(--text-secondary)]">
              {user.email}
            </p>
          </div>

          <div className="py-1">
            <DropdownMenu.Item asChild>
              <Link
                href="/history"
                className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[10px] px-3 text-sm font-medium text-[color:var(--text-primary)] outline-none transition-colors data-[highlighted]:bg-[color:var(--surface-subtle)]"
              >
                <ClockCounterClockwise size={16} aria-hidden="true" className="shrink-0 text-[color:var(--text-secondary)]" />
                <span>{id.nav.history}</span>
              </Link>
            </DropdownMenu.Item>

            <DropdownMenu.Item asChild>
              <Link
                href="/changelog"
                className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[10px] px-3 text-sm font-medium text-[color:var(--text-primary)] outline-none transition-colors data-[highlighted]:bg-[color:var(--surface-subtle)]"
              >
                <Note size={16} aria-hidden="true" className="shrink-0 text-[color:var(--text-secondary)]" />
                <span>{id.nav.changelog}</span>
              </Link>
            </DropdownMenu.Item>
          </div>

          <DropdownMenu.Separator className="my-1 h-px bg-[color:var(--border-subtle)]" />

          <DropdownMenu.Item
            disabled={isLoggingOut}
            onSelect={(event) => {
              event.preventDefault();
              void handleLogout();
            }}
            className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[10px] px-3 text-sm font-medium text-[color:var(--status-error-fg)] outline-none transition-colors data-[disabled]:cursor-not-allowed data-[disabled]:opacity-60 data-[highlighted]:bg-[color:var(--status-error-bg)]"
          >
            <SignOut size={16} aria-hidden="true" className="shrink-0" />
            <span>{id.nav.logout}</span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
