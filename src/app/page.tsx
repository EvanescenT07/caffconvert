import { Suspense } from "react";
import { MotionReveal } from "@/design-system/components/MotionReveal";
import { StepLine } from "@/design-system/components/StepLine";
import { ConverterCard } from "@/features/converter/ConverterCard";
import { OperationalFaq } from "@/features/faq/OperationalFaq";
import { id } from "@/lib/i18n/id";

function ConverterCardFallback() {
  return (
    <div
      aria-busy="true"
      className="mx-auto w-full max-w-[780px] rounded-[20px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)] p-5 sm:p-7"
    >
      <div className="h-12 w-full animate-pulse rounded-[12px] bg-[color:var(--surface-subtle)] motion-reduce:animate-none" />
      <div className="mt-4 h-11 w-full animate-pulse rounded-[12px] bg-[color:var(--surface-subtle)] motion-reduce:animate-none" />
      <div className="mt-5 h-24 w-full animate-pulse rounded-[14px] bg-[color:var(--surface-subtle)] motion-reduce:animate-none" />
    </div>
  );
}

export default function HomePage() {
  return (
    <div className="mx-auto max-w-[1040px] px-4 sm:px-6">
      <section className="pt-10 pb-16 sm:pt-14 sm:pb-24">
        <div className="mx-auto mb-8 max-w-[680px] space-y-3 text-center sm:mb-10">
          <h1 className="text-[clamp(1.875rem,4.4vw,3rem)] font-bold leading-[1.1] tracking-[-0.03em] text-[color:var(--text-primary)]">
            {id.hero.title}
          </h1>
          <p className="mx-auto max-w-[60ch] text-[clamp(0.9375rem,1.4vw,1.0625rem)] leading-relaxed text-[color:var(--text-secondary)]">
            {id.hero.subtitle}
          </p>
        </div>

        <MotionReveal immediate delay={0.07} y={10}>
          <Suspense fallback={<ConverterCardFallback />}>
            <ConverterCard />
          </Suspense>
        </MotionReveal>
      </section>

      <div className="border-t border-[color:var(--border-subtle)] py-14 sm:py-20">
        <StepLine
          heading={id.stepLine.heading}
          subtitle={id.stepLine.subtitle}
          steps={id.stepLine.steps}
        />
      </div>

      <div className="pt-2 pb-20 sm:pt-4 sm:pb-28">
        <OperationalFaq />
      </div>
    </div>
  );
}
