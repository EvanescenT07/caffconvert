"use client";

import { useSyncExternalStore } from "react";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { Moon, Sun } from "@phosphor-icons/react/ssr";
import { useTheme } from "next-themes";
import { cn } from "@/lib/utils";

export interface ThemeSwitchProps {
  ariaLabel: string;
  switchToLightLabel?: string;
  switchToDarkLabel?: string;
  className?: string;
}

const emptySubscribe = () => () => {};

export function ThemeSwitch({
  ariaLabel,
  switchToLightLabel,
  switchToDarkLabel,
  className,
}: ThemeSwitchProps) {
  const { resolvedTheme, setTheme } = useTheme();
  const isMounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  const isDark = isMounted && resolvedTheme === "dark";
  const effectiveLabel = isMounted
    ? isDark
      ? switchToLightLabel ?? ariaLabel
      : switchToDarkLabel ?? ariaLabel
    : ariaLabel;

  return (
    <SwitchPrimitive.Root
      checked={isDark}
      disabled={!isMounted}
      onCheckedChange={(checked) => setTheme(checked ? "dark" : "light")}
      aria-label={effectiveLabel}
      className={cn(
        "group relative inline-flex min-h-11 min-w-[60px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--accent-primary)] disabled:cursor-default",
        className
      )}
    >
      <span
        aria-hidden="true"
        className="relative flex h-8 w-[56px] items-center rounded-full border border-[color:var(--border-control)] bg-[color:var(--surface-subtle)] p-0.5 transition-colors duration-200"
      >
        <SwitchPrimitive.Thumb
          className={cn(
            "pointer-events-none inline-flex h-[26px] w-[26px] items-center justify-center rounded-full bg-[color:var(--surface-solid)] text-[color:var(--text-primary)] shadow-[0_1px_2px_rgba(0,0,0,0.16)] transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
            isDark ? "translate-x-[24px]" : "translate-x-0"
          )}
        >
          {isMounted ? (
            isDark ? (
              <Moon size={14} weight="fill" aria-hidden="true" />
            ) : (
              <Sun size={14} weight="fill" aria-hidden="true" />
            )
          ) : (
            <span className="h-3.5 w-3.5 rounded-full bg-[color:var(--border-subtle)]" />
          )}
        </SwitchPrimitive.Thumb>
      </span>
    </SwitchPrimitive.Root>
  );
}
