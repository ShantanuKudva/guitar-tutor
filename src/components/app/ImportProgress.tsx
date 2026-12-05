"use client";

import { Check, Loader2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { isOffline, MESSAGES } from "@/lib/http";
import { cn } from "@/lib/utils";
import {
  DEFAULT_STEP_LABELS,
  IMPORT_STEPS,
  type ImportDraft,
  type ImportEvent,
  type ImportFailure,
  type ImportStepEvent,
  type ImportStepId,
} from "./import-types";

type ImportProgressProps = {
  /** Import job id from POST /api/import. Remount (key) to follow a new job. */
  jobId: string;
  onDraft?: (draft: ImportDraft) => void;
  onError?: (failure: ImportFailure) => void;
  onDone?: () => void;
  /** Hide the progress bar, e.g. on the failure screen. */
  hideBar?: boolean;
};

type Steps = Partial<Record<ImportStepId, ImportStepEvent>>;

export function formatMs(ms: number): string {
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

export function ImportProgress({
  jobId,
  onDraft,
  onError,
  onDone,
  hideBar,
}: ImportProgressProps) {
  const [steps, setSteps] = useState<Steps>({});
  const [phase, setPhase] = useState<"live" | "drafted" | "failed">("live");

  // Latest callbacks without reopening the stream when the parent re-renders.
  const handlers = useRef({ onDraft, onError, onDone });
  useEffect(() => {
    handlers.current = { onDraft, onError, onDone };
  });

  useEffect(() => {
    const es = new EventSource(
      `/api/import/${encodeURIComponent(jobId)}/events`,
    );
    let finished = false;

    const fail = (failure: ImportFailure) => {
      finished = true;
      es.close();
      setPhase("failed");
      handlers.current.onError?.(failure);
    };

    es.onmessage = (msg: MessageEvent<string>) => {
      let ev: ImportEvent;
      try {
        ev = JSON.parse(msg.data) as ImportEvent;
      } catch {
        return;
      }
      switch (ev.type) {
        case "step":
          setSteps((s) => ({ ...s, [ev.step]: ev }));
          break;
        case "draft":
          // The draft is everything the review needs; a later disconnect isn't a failure.
          finished = true;
          setPhase("drafted");
          handlers.current.onDraft?.({
            song: ev.song,
            lesson: ev.lesson,
            warnings: ev.warnings ?? [],
          });
          break;
        case "error":
          fail({ message: ev.message, retryable: ev.retryable });
          break;
        case "done":
          finished = true;
          es.close();
          handlers.current.onDone?.();
          break;
      }
    };

    // EventSource would reconnect on its own; a dropped stream mid-import is a failure.
    es.onerror = () => {
      if (!finished)
        fail({
          message: isOffline()
            ? MESSAGES.offline
            : "Lost touch with the import before it finished. Retry to run it again.",
          retryable: true,
        });
    };

    return () => {
      finished = true;
      es.close();
    };
  }, [jobId]);

  const list = IMPORT_STEPS.map((id) => {
    const ev = steps[id];
    // Once the import has failed, nothing is still running.
    const status = ev
      ? phase === "failed" && ev.status === "running"
        ? "error"
        : ev.status
      : "todo";
    return { id, ev, status } as const;
  });

  const settled = list.filter(
    (s) => s.status === "ok" || s.status === "warn",
  ).length;
  const running = list.some((s) => s.status === "running") ? 0.5 : 0;
  const pct =
    phase === "drafted"
      ? 100
      : Math.round(((settled + running) / IMPORT_STEPS.length) * 100);

  return (
    <div className="grid gap-3">
      {!hideBar && (
        <div
          role="progressbar"
          aria-label="Import progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          className="bg-muted h-1.5 overflow-hidden rounded-full"
        >
          <div
            className="bg-primary h-full rounded-full transition-[width] duration-500"
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
      <ul className="grid gap-0.5" aria-label="Import steps">
        {list.map(({ id, ev, status }) => (
          <li
            key={id}
            data-status={status}
            className={cn(
              "grid grid-cols-[20px_1fr_auto] items-start gap-2.5 rounded-md px-1 py-1.5",
              status === "todo" && "text-muted-foreground",
            )}
          >
            <StepIcon status={status} />
            <div className="min-w-0">
              <div
                className={cn("text-sm", status === "running" && "font-medium")}
              >
                {ev?.label ?? DEFAULT_STEP_LABELS[id]}
              </div>
              {ev?.detail && (
                <small className="text-muted-foreground block text-xs break-words">
                  {ev.detail}
                </small>
              )}
            </div>
            <span className="text-muted-foreground pt-0.5 font-mono text-xs">
              {status === "running"
                ? "…"
                : ev?.ms !== undefined
                  ? formatMs(ev.ms)
                  : ""}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function StepIcon({ status }: { status: ImportStepEvent["status"] | "todo" }) {
  const base = "mt-px grid size-5 place-items-center rounded-full";
  switch (status) {
    case "ok":
      return (
        <span
          className={cn(base, "bg-primary text-primary-foreground")}
          aria-label="Done"
        >
          <Check className="size-3" strokeWidth={3} aria-hidden />
        </span>
      );
    case "running":
      return (
        <span className={cn(base, "text-primary")} aria-label="In progress">
          <Loader2 className="size-4 animate-spin" aria-hidden />
        </span>
      );
    case "warn":
      return (
        <span
          className={cn(base, "bg-amber-500 text-xs font-bold text-white")}
          aria-label="Warning"
        >
          !
        </span>
      );
    case "error":
      return (
        <span
          className={cn(base, "bg-destructive text-white")}
          aria-label="Failed"
        >
          <X className="size-3" strokeWidth={3} aria-hidden />
        </span>
      );
    default:
      return (
        <span
          className={cn(base, "border-border border")}
          aria-label="Not started"
        />
      );
  }
}
