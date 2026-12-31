"use client";

import { useEffect, useState } from "react";
import { StatusBadge } from "@/design-system/components/StatusBadge";
import { id } from "@/lib/i18n/id";
import type { HealthResponse } from "@/lib/types/domain";

type HealthFetchState =
  | { kind: "loading" }
  | { kind: "ready"; data: HealthResponse }
  | { kind: "error" };

export function PlatformHealthWidget() {
  const [state, setState] = useState<HealthFetchState>({ kind: "loading" });

  useEffect(() => {
    const controller = new AbortController();

    void (async () => {
      try {
        const response = await fetch("/api/health", {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
        });
        const payload = (await response.json()) as HealthResponse;
        if (!controller.signal.aborted && payload && typeof payload.database === "string") {
          setState({ kind: "ready", data: payload });
        } else if (!controller.signal.aborted) {
          setState({ kind: "error" });
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        if (error instanceof TypeError || error instanceof SyntaxError) {
          if (!controller.signal.aborted) {
            setState({ kind: "error" });
          }
          return;
        }
        throw error;
      }
    })();

    return () => {
      controller.abort();
    };
  }, []);

  if (state.kind === "loading") {
    return (
      <div className="space-y-2" aria-busy="true">
        <div className="h-5 w-36 animate-pulse rounded bg-[color:var(--surface-subtle)] motion-reduce:animate-none" />
        <div className="h-5 w-44 animate-pulse rounded bg-[color:var(--surface-subtle)] motion-reduce:animate-none" />
      </div>
    );
  }

  if (state.kind === "error") {
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs text-[color:var(--text-secondary)]">
        <StatusBadge status="failed" label={id.status.unavailable} />
      </div>
    );
  }

  const { data } = state;
  const dbStatusLabel =
    data.database === "connected"
      ? id.status.connected
      : data.database === "unconfigured"
        ? id.status.unconfigured
        : id.status.unavailable;
  const dbBadgeKind =
    data.database === "connected"
      ? "operational"
      : data.database === "unconfigured"
        ? "degraded"
        : "failed";

  const workerBadgeKind = data.worker === "configured" ? "operational" : "degraded";
  const workerLabel =
    data.worker === "configured" ? id.status.configured : id.status.unconfigured;

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 text-xs text-[color:var(--text-secondary)]">
        <div className="flex items-center justify-between gap-3">
          <span>{id.status.databaseLabel}</span>
          <StatusBadge status={dbBadgeKind} label={dbStatusLabel} />
        </div>
        <div className="flex items-center justify-between gap-3">
          <span>{id.status.workerLabel}</span>
          <StatusBadge status={workerBadgeKind} label={workerLabel} />
        </div>
      </div>

      {data.platforms.length > 0 ? (
        <ul className="space-y-2 border-t border-[color:var(--border-subtle)] pt-3">
          {data.platforms.map((item) => (
            <li
              key={item.platform}
              className="flex items-center justify-between gap-3 text-xs text-[color:var(--text-secondary)]"
            >
              <span>{id.status.platformNames[item.platform]}</span>
              <StatusBadge
                status={item.isEnabled ? item.status : "maintenance"}
                label={
                  item.isEnabled
                    ? id.status.platforms[item.status]
                    : id.status.platforms.maintenance
                }
              />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
