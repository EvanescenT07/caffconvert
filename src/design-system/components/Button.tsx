import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { SpinnerGap } from "@phosphor-icons/react/ssr";
import { cn } from "@/lib/utils";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  isLoading?: boolean;
  leadingIcon?: ReactNode;
  trailingIcon?: ReactNode;
  fullWidth?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "bg-[color:var(--accent-cta)] text-white border border-transparent hover:bg-[color:var(--accent-cta-hover)] active:translate-y-px",
  secondary:
    "bg-[color:var(--surface-solid)] text-[color:var(--text-primary)] border border-[color:var(--border-control)] hover:bg-[color:var(--surface-subtle)] active:translate-y-px",
  ghost:
    "bg-transparent text-[color:var(--text-primary)] border border-transparent hover:bg-[color:var(--surface-subtle)] active:translate-y-px",
  danger:
    "bg-[color:var(--status-error-bg)] text-[color:var(--status-error-fg)] border border-[color:var(--status-error-fg)]/35 hover:border-[color:var(--status-error-fg)]/60 active:translate-y-px",
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: "min-h-11 px-3.5 text-sm gap-1.5 rounded-[10px]",
  md: "min-h-11 px-4 text-sm gap-2 rounded-[12px]",
  lg: "min-h-12 px-6 text-[15px] gap-2.5 rounded-[12px]",
};

export function Button({
  variant = "primary",
  size = "md",
  isLoading = false,
  leadingIcon,
  trailingIcon,
  fullWidth = false,
  disabled,
  type = "button",
  className,
  children,
  ref,
  ...rest
}: ButtonProps) {
  const isDisabled = Boolean(disabled || isLoading);

  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      aria-busy={isLoading || undefined}
      className={cn(
        "inline-flex shrink-0 cursor-pointer items-center justify-center font-semibold tracking-[-0.01em] whitespace-nowrap transition-[background-color,border-color,color,transform,opacity] duration-150 select-none disabled:cursor-not-allowed disabled:opacity-60 disabled:active:translate-y-0",
        variantClasses[variant],
        sizeClasses[size],
        fullWidth && "w-full",
        className
      )}
      {...rest}
    >
      {isLoading ? (
        <SpinnerGap
          size={size === "lg" ? 18 : 16}
          weight="bold"
          aria-hidden="true"
          className="shrink-0 animate-spin motion-reduce:animate-none"
        />
      ) : (
        leadingIcon && <span className="inline-flex shrink-0 items-center">{leadingIcon}</span>
      )}
      <span className="truncate">{children}</span>
      {!isLoading && trailingIcon ? (
        <span className="inline-flex shrink-0 items-center">{trailingIcon}</span>
      ) : null}
    </button>
  );
}
