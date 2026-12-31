"use client";

import { useId } from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import type { Icon } from "@phosphor-icons/react/lib";
import { InstagramLogo, TiktokLogo, YoutubeLogo } from "@phosphor-icons/react/ssr";
import { motion, useReducedMotion } from "motion/react";
import type { Platform } from "@/lib/types/domain";
import { cn } from "@/lib/utils";
import { motion as motionTokens } from "../tokens";
import { StatusBadge } from "./StatusBadge";

export interface PlatformTabItem {
  value: Platform;
  label: string;
  badge?: string;
  disabled?: boolean;
}

export interface PlatformTabsProps {
  value: Platform;
  onValueChange: (value: Platform) => void;
  items: readonly PlatformTabItem[];
  ariaLabel: string;
  className?: string;
}

const platformIcons: Record<Platform, Icon> = {
  youtube: YoutubeLogo,
  tiktok: TiktokLogo,
  instagram_story: InstagramLogo,
};

export function PlatformTabs({
  value,
  onValueChange,
  items,
  ariaLabel,
  className,
}: PlatformTabsProps) {
  const indicatorId = useId();
  const shouldReduceMotion = useReducedMotion();

  return (
    <TabsPrimitive.Root
      value={value}
      onValueChange={(nextValue) => onValueChange(nextValue as Platform)}
      className={cn("w-full min-w-0", className)}
    >
      <div className="max-w-full overflow-x-auto p-1">
        <TabsPrimitive.List
          aria-label={ariaLabel}
          className="inline-flex min-w-full items-center gap-1 rounded-[14px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-subtle)] p-1 sm:w-full"
        >
          {items.map((item) => {
            const Icon = platformIcons[item.value];
            const isActive = item.value === value;

            return (
              <TabsPrimitive.Trigger
                key={item.value}
                value={item.value}
                disabled={item.disabled}
                className={cn(
                  "relative inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-[10px] px-3.5 text-sm font-semibold whitespace-nowrap transition-colors duration-150 select-none sm:flex-1",
                  isActive
                    ? "text-[color:var(--text-primary)]"
                    : "text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]",
                  item.disabled && "cursor-not-allowed opacity-50"
                )}
              >
                {isActive ? (
                  <motion.span
                    layoutId={`platform-tab-indicator-${indicatorId}`}
                    transition={
                      shouldReduceMotion
                        ? { duration: 0 }
                        : {
                            duration: motionTokens.durationBase,
                            ease: motionTokens.easeOut,
                          }
                    }
                    className="pointer-events-none absolute inset-0 rounded-[10px] border border-[color:var(--border-control)]/45 bg-[color:var(--surface-solid)] shadow-[0_1px_2px_rgba(22,24,29,0.08)]"
                  />
                ) : null}
                <Icon
                  size={18}
                  weight={isActive ? "fill" : "regular"}
                  aria-hidden="true"
                  className={cn(
                    "relative z-10 shrink-0",
                    isActive && "text-[color:var(--accent-text)]"
                  )}
                />
                <span className="relative z-10">{item.label}</span>
                {item.badge ? (
                  <StatusBadge
                    status="beta"
                    label={item.badge}
                    className="relative z-10 px-1.5 py-0.5 text-[11px]"
                  />
                ) : null}
              </TabsPrimitive.Trigger>
            );
          })}
        </TabsPrimitive.List>
      </div>
    </TabsPrimitive.Root>
  );
}
