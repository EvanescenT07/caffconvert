import { cn } from "@/lib/utils";
import { StatusBadge } from "./StatusBadge";

export interface BrandMarkProps {
  compact?: boolean;
  betaLabel?: string;
  className?: string;
}

export function BrandMark({ compact = false, betaLabel, className }: BrandMarkProps) {
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-2.5 select-none", className)}>
      {/* TODO: Replace with final public/logo-caffconvert.png asset. */}
      <svg
        data-placeholder="logo"
        width={compact ? 28 : 32}
        height={compact ? 28 : 32}
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect width="32" height="32" rx="9" fill="var(--accent-cta)" />
        <path
          d="M11 10.5L22.5 16L11 21.5V10.5Z"
          fill="#FFFFFF"
        />
        <rect x="8" y="10.5" width="2.2" height="11" rx="1.1" fill="#FFFFFF" fillOpacity="0.72" />
      </svg>
      {!compact && (
        <span className="inline-flex items-center gap-2">
          <span className="text-[17px] font-bold tracking-[-0.025em] text-[color:var(--text-primary)]">
            CaffConvert
          </span>
          {betaLabel ? <StatusBadge status="beta" label={betaLabel} /> : null}
        </span>
      )}
    </span>
  );
}
