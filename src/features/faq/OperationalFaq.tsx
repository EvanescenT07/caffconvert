"use client";

import * as Accordion from "@radix-ui/react-accordion";
import { CaretDown } from "@phosphor-icons/react";
import { MotionReveal } from "@/design-system/components/MotionReveal";
import { id } from "@/lib/i18n/id";

export function OperationalFaq() {
  return (
    <MotionReveal y={12} className="w-full min-w-0">
      <section aria-labelledby="faq-heading" className="w-full min-w-0">
      <div className="mb-8 max-w-2xl space-y-2">
        <h2
          id="faq-heading"
          className="text-xl font-bold tracking-[-0.02em] text-[color:var(--text-primary)] sm:text-2xl"
        >
          {id.faq.heading}
        </h2>
        <p className="text-sm leading-relaxed text-[color:var(--text-secondary)] sm:text-[15px]">
          {id.faq.subtitle}
        </p>
      </div>

      <Accordion.Root type="single" collapsible className="space-y-2.5">
        {id.faq.items.map((item) => (
          <Accordion.Item
            key={item.id}
            value={item.id}
            className="overflow-hidden rounded-[14px] border border-[color:var(--border-subtle)] bg-[color:var(--surface-solid)]"
          >
            <Accordion.Header className="flex">
              <Accordion.Trigger className="group flex min-h-12 w-full cursor-pointer items-center justify-between gap-4 px-5 py-3.5 text-left text-sm font-semibold text-[color:var(--text-primary)] transition-colors hover:bg-[color:var(--surface-subtle)]/50 sm:text-[15px]">
                <span className="min-w-0">{item.question}</span>
                <CaretDown
                  size={18}
                  weight="bold"
                  aria-hidden="true"
                  className="shrink-0 text-[color:var(--text-secondary)] transition-transform duration-200 group-data-[state=open]:rotate-180"
                />
              </Accordion.Trigger>
            </Accordion.Header>
            <Accordion.Content className="cc-accordion-content">
              <div className="border-t border-[color:var(--border-subtle)] px-5 py-4 text-sm leading-relaxed text-[color:var(--text-secondary)]">
                {item.answer}
              </div>
            </Accordion.Content>
          </Accordion.Item>
        ))}
      </Accordion.Root>
    </section>
    </MotionReveal>
  );
}
