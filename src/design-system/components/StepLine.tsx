"use client";

import { motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { motion as motionTokens } from "../tokens";

export interface StepLineItem {
  number: string;
  title: string;
  description: string;
}

export interface StepLineProps {
  steps: readonly StepLineItem[];
  activeStep?: number;
  heading?: string;
  subtitle?: string;
  ariaLabel?: string;
  className?: string;
}

export function StepLine({
  steps,
  activeStep,
  heading,
  subtitle,
  ariaLabel,
  className,
}: StepLineProps) {
  const shouldReduceMotion = useReducedMotion();

  return (
    <section
      aria-label={heading ? undefined : ariaLabel}
      className={cn("w-full min-w-0", className)}
    >
      {heading || subtitle ? (
        <div className="mb-8 max-w-2xl space-y-2">
          {heading ? (
            <h2 className="text-xl font-bold tracking-[-0.02em] text-[color:var(--text-primary)] sm:text-2xl">
              {heading}
            </h2>
          ) : null}
          {subtitle ? (
            <p className="text-sm leading-relaxed text-[color:var(--text-secondary)] sm:text-[15px]">
              {subtitle}
            </p>
          ) : null}
        </div>
      ) : null}

      <ol className="flex flex-col md:grid md:grid-cols-4 md:gap-6">
        {steps.map((step, index) => {
          const stepPosition = index + 1;
          const isCompleted = typeof activeStep === "number" && stepPosition < activeStep;
          const isCurrent = typeof activeStep === "number" && stepPosition === activeStep;
          const isLast = index === steps.length - 1;
          const isConnectorActive = isCompleted;

          return (
            <motion.li
              key={step.number}
              aria-current={isCurrent ? "step" : undefined}
              initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 12 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{
                duration: shouldReduceMotion ? 0.12 : 0.3,
                delay: shouldReduceMotion ? 0 : index * 0.06,
                ease: motionTokens.easeOut,
              }}
              className="relative flex gap-4 pb-7 last:pb-0 md:flex-col md:gap-4 md:pb-0"
            >
              <div className="relative flex shrink-0 flex-col items-center md:w-full md:flex-row">
                <span
                  className={cn(
                    "font-mono tabular-nums inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border text-[13px] font-semibold transition-colors duration-200",
                    isCurrent
                      ? "border-[color:var(--accent-primary)] bg-[color:var(--accent-cta)] text-white"
                      : isCompleted
                        ? "border-[color:var(--accent-primary)] bg-[color:var(--surface-solid)] text-[color:var(--accent-text)]"
                        : "border-[color:var(--border-control)] bg-[color:var(--surface-solid)] text-[color:var(--text-primary)]"
                  )}
                >
                  {step.number}
                </span>

                {!isLast ? (
                  <>
                    <span
                      aria-hidden="true"
                      className={cn(
                        "mt-2 w-px flex-1 md:hidden",
                        isConnectorActive
                          ? "bg-[color:var(--accent-primary)]"
                          : "bg-[color:var(--border-subtle)]"
                      )}
                    />
                    <span
                      aria-hidden="true"
                      className={cn(
                        "ml-3 hidden h-px flex-1 md:block",
                        isConnectorActive
                          ? "bg-[color:var(--accent-primary)]"
                          : "bg-[color:var(--border-subtle)]"
                      )}
                    />
                  </>
                ) : null}
              </div>

              <div className="min-w-0 space-y-1.5 pt-1 md:pt-0">
                <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-[color:var(--text-primary)]">
                  {step.title}
                </h3>
                <p className="text-sm leading-relaxed text-[color:var(--text-secondary)]">
                  {step.description}
                </p>
              </div>
            </motion.li>
          );
        })}
      </ol>
    </section>
  );
}
