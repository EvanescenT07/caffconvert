import { useId, type InputHTMLAttributes, type ReactNode, type Ref } from "react";
import { cn } from "@/lib/utils";

export interface TextInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  label?: string;
  hideLabel?: boolean;
  error?: string;
  hint?: string;
  leadingIcon?: ReactNode;
  trailingElement?: ReactNode;
  mono?: boolean;
  containerClassName?: string;
  ref?: Ref<HTMLInputElement>;
}

export function TextInput({
  label,
  hideLabel = false,
  error,
  hint,
  leadingIcon,
  trailingElement,
  mono = false,
  containerClassName,
  className,
  id: providedId,
  disabled,
  ref,
  ...rest
}: TextInputProps) {
  const generatedId = useId();
  const inputId = providedId ?? generatedId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;

  return (
    <div className={cn("flex w-full min-w-0 flex-col gap-1.5", containerClassName)}>
      {label ? (
        <label
          htmlFor={inputId}
          className={cn(
            "text-sm font-medium text-[color:var(--text-primary)]",
            hideLabel && "sr-only"
          )}
        >
          {label}
        </label>
      ) : null}

      <div
        className={cn(
          "flex min-h-11 w-full min-w-0 items-center gap-2 rounded-[12px] border bg-[color:var(--surface-solid)] px-3 transition-colors duration-150",
          error
            ? "border-[color:var(--status-error-fg)]"
            : "border-[color:var(--border-control)] focus-within:border-[color:var(--accent-primary)]",
          "focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[color:var(--accent-primary)]",
          disabled && "cursor-not-allowed opacity-60"
        )}
      >
        {leadingIcon ? (
          <span
            aria-hidden="true"
            className="inline-flex shrink-0 items-center text-[color:var(--text-secondary)]"
          >
            {leadingIcon}
          </span>
        ) : null}

        <input
          ref={ref}
          id={inputId}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cn(
            "min-h-11 w-full min-w-0 flex-1 bg-transparent text-sm text-[color:var(--text-primary)] placeholder:text-[color:var(--text-secondary)]/85 focus:outline-none disabled:cursor-not-allowed",
            mono && "font-mono text-[13px] tracking-[-0.01em]",
            className
          )}
          {...rest}
        />

        {trailingElement ? (
          <span className="inline-flex shrink-0 items-center gap-1">{trailingElement}</span>
        ) : null}
      </div>

      {error ? (
        <p
          id={errorId}
          role="alert"
          className="text-xs font-medium text-[color:var(--status-error-fg)]"
        >
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-xs text-[color:var(--text-secondary)]">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
