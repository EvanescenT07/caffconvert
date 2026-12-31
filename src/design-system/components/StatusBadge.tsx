import type { Icon, IconProps } from "@phosphor-icons/react/lib";
import {
  CheckCircle,
  Clock,
  Flask,
  Hourglass,
  Prohibit,
  SpinnerGap,
  Warning,
  Wrench,
  XCircle,
} from "@phosphor-icons/react/ssr";
import type { JobStatus, PlatformHealthStatus } from "@/lib/types/domain";
import { cn } from "@/lib/utils";

export type StatusBadgeKind = PlatformHealthStatus | JobStatus | "beta";

export interface StatusBadgeProps {
  status: StatusBadgeKind;
  label: string;
  className?: string;
}

interface StatusStyle {
  colors: string;
  icon: Icon;
  weight: IconProps["weight"];
  spin?: boolean;
}

const statusStyles: Record<StatusBadgeKind, StatusStyle> = {
  operational: {
    colors:
      "bg-[color:var(--status-success-bg)] text-[color:var(--status-success-fg)] border-[color:var(--status-success-fg)]/25",
    icon: CheckCircle,
    weight: "fill",
  },
  completed: {
    colors:
      "bg-[color:var(--status-success-bg)] text-[color:var(--status-success-fg)] border-[color:var(--status-success-fg)]/25",
    icon: CheckCircle,
    weight: "fill",
  },
  degraded: {
    colors:
      "bg-[color:var(--status-warning-bg)] text-[color:var(--status-warning-fg)] border-[color:var(--status-warning-fg)]/25",
    icon: Warning,
    weight: "fill",
  },
  maintenance: {
    colors:
      "bg-[color:var(--status-warning-bg)] text-[color:var(--status-warning-fg)] border-[color:var(--status-warning-fg)]/25",
    icon: Wrench,
    weight: "fill",
  },
  beta: {
    colors:
      "bg-[color:var(--status-warning-bg)] text-[color:var(--status-warning-fg)] border-[color:var(--status-warning-fg)]/30",
    icon: Flask,
    weight: "bold",
  },
  queued: {
    colors:
      "bg-[color:var(--surface-subtle)] text-[color:var(--text-secondary)] border-[color:var(--border-control)]/45",
    icon: Clock,
    weight: "bold",
  },
  processing: {
    colors:
      "bg-[color:var(--surface-subtle)] text-[color:var(--accent-text)] border-[color:var(--accent-primary)]/40",
    icon: SpinnerGap,
    weight: "bold",
    spin: true,
  },
  failed: {
    colors:
      "bg-[color:var(--status-error-bg)] text-[color:var(--status-error-fg)] border-[color:var(--status-error-fg)]/25",
    icon: XCircle,
    weight: "fill",
  },
  cancelled: {
    colors:
      "bg-[color:var(--surface-subtle)] text-[color:var(--text-secondary)] border-[color:var(--border-control)]/45",
    icon: Prohibit,
    weight: "bold",
  },
  expired: {
    colors:
      "bg-[color:var(--surface-subtle)] text-[color:var(--text-secondary)] border-[color:var(--border-control)]/45",
    icon: Hourglass,
    weight: "bold",
  },
};

export function StatusBadge({ status, label, className }: StatusBadgeProps) {
  const style = statusStyles[status];
  const Icon = style.icon;

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold tracking-[0.01em] whitespace-nowrap",
        style.colors,
        className
      )}
    >
      <Icon
        size={12}
        weight={style.weight}
        aria-hidden="true"
        className={cn("shrink-0", style.spin && "animate-spin motion-reduce:animate-none")}
      />
      <span>{label}</span>
    </span>
  );
}
