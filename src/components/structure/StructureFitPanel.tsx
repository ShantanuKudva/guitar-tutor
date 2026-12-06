"use client";

/*
 * "Fit structure to recording": counts the bars the synced record plays between line starts and proposes a
 * song with whole bars removed or repeated so the sheet matches. Shows the steps live, then a per-line
 * table (sheet → record bars, the change, flagged lines with the reason) with Accept (backs up song.json and
 * sync.json, saves, re-derives the sync, then reloads the page) or Discard. "Undo last fix" restores the
 * newest backup, shared with the rhythm fix. Renders nothing for a song without a sync and without backups.
 * Mock: catalogue/pages/structure.html.
 */

import { Check, Loader2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ErrorAlert } from "@/components/app/ErrorAlert";
import { formatMs } from "@/components/app/ImportProgress";
import { Button } from "@/components/ui/button";
import { errorMessage, fetchJson, fetchOk, HttpError, isOffline, MESSAGES } from "@/lib/http";
import type { StructureReport, StructureReportLine, TimingTotals } from "@/lib/structure/fit";
import type { StructureEvent, StructureResult, StructureStep } from "@/lib/structure/jobs";
import { cn } from "@/lib/utils";

const STEPS: readonly StructureStep[] = ["read", "measure", "plan"];
const STEP_LABELS: Record<StructureStep, string> = {
  read: "Reading the sync",
  measure: "Measuring bars on the record",
  plan: "Planning the edits",
};

type StepEvent = Extract<StructureEvent, { type: "step" }>;
type Status = { synced: boolean; running: { id: string } | null; pending: StructureResult | null; versions: number };
type Phase =
  | { kind: "idle" }
  | { kind: "running"; id: string }
  | { kind: "failed"; id?: string; message: string; retryable: boolean }
  | { kind: "report"; result: StructureResult }
  | { kind: "saved"; note?: string };

export type StructureFitPanelProps = {
  slug: string;
  /** Called after Accept or Undo saved song.json. Defaults to reloading the page. */
  onSaved?: () => void;
  className?: string;
};

const base = (slug: string) => `/api/songs/${encodeURIComponent(slug)}/structure`;
const reload = () => window.location.reload();

export function StructureFitPanel({ slug, onSaved = reload, className }: StructureFitPanelProps) {
  const [status, setStatus] = useState<Status | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [stepLog, setStepLog] = useState<{ id: string; steps: Partial<Record<StructureStep, StepEvent>> }>({ id: "", steps: {} });
  const [busy, setBusy] = useState<"start" | "accept" | "discard" | "undo" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetchJson<Status>(base(slug))
      .then((s) => {
        if (!live || !s) return;
        setStatus(s);
        setPhase((p) => {
          if (p.kind !== "idle") return p;
          if (s.running) return { kind: "running", id: s.running.id };
          if (s.pending) return { kind: "report", result: s.pending };
          return p;
        });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [slug]);

  const runningId = phase.kind === "running" ? phase.id : null;
  useEffect(() => {
    if (!runningId) return;
    const es = new EventSource(`${base(slug)}/${encodeURIComponent(runningId)}/events`);
    let finished = false;
    es.onmessage = (msg: MessageEvent<string>) => {
      let ev: StructureEvent;
      try {
        ev = JSON.parse(msg.data) as StructureEvent;
      } catch {
        return;
      }
      if (ev.type === "step") setStepLog((log) => ({ id: runningId, steps: { ...(log.id === runningId ? log.steps : {}), [ev.step]: ev } }));
      else if (ev.type === "report") {
        finished = true;
        const { type: _t, ...result } = ev;
        void _t;
        setPhase({ kind: "report", result });
      } else if (ev.type === "error") {
        finished = true;
        es.close();
        setPhase({ kind: "failed", id: runningId, message: ev.message, retryable: ev.retryable });
      } else if (ev.type === "done") {
        finished = true;
        es.close();
      }
    };
    es.onerror = () => {
      if (finished) return;
      finished = true;
      es.close();
      setPhase({ kind: "failed", id: runningId, message: isOffline() ? MESSAGES.offline : "Lost touch with the structure fit before it finished. Try again to pick it up.", retryable: true });
    };
    return () => {
      finished = true;
      es.close();
    };
  }, [slug, runningId]);

  const start = useCallback(async () => {
    setBusy("start");
    setActionError(null);
    try {
      const { id } = await fetchJson<{ id: string }>(base(slug), { method: "POST" });
      setPhase({ kind: "running", id });
    } catch (e) {
      setPhase({ kind: "failed", message: errorMessage(e), retryable: !(e instanceof HttpError && e.code === "needs_sync") });
    } finally {
      setBusy(null);
    }
  }, [slug]);

  const accept = async (result: StructureResult) => {
    setBusy("accept");
    setActionError(null);
    try {
      const r = await fetchJson<{ saved: boolean; resynced: boolean; note?: string }>(`${base(slug)}/${encodeURIComponent(result.id)}/accept`, { method: "POST" });
      setPhase({ kind: "saved", note: r?.note });
      onSaved();
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const discard = async (id?: string) => {
    setBusy("discard");
    setActionError(null);
    try {
      if (id)
        await fetchOk(`${base(slug)}/${encodeURIComponent(id)}`, { method: "DELETE" }).catch((e) => {
          if (!(e instanceof HttpError && e.status === 404)) throw e;
        });
      setPhase({ kind: "idle" });
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const undo = async () => {
    setBusy("undo");
    setActionError(null);
    try {
      await fetchJson(`/api/songs/${encodeURIComponent(slug)}/versions`, { method: "POST" });
      setPhase({ kind: "saved" });
      onSaved();
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  if (!status || (!status.synced && !status.versions && phase.kind === "idle")) return null;

  const runId = phase.kind === "running" ? phase.id : phase.kind === "failed" ? phase.id : undefined;
  const steps = runId && stepLog.id === runId ? stepLog.steps : {};
  const canStart = phase.kind === "idle" || phase.kind === "failed" || phase.kind === "saved";

  return (
    <section aria-label="Fit structure to recording" className={cn("bg-card border-border grid gap-3 rounded-[calc(var(--radius)+2px)] border px-4 py-3.5", className)}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="font-display text-[17px] font-bold">Bars from the record</h2>
        <span className="flex-1" />
        {canStart && status.versions > 0 && (
          <Button variant="outline" size="sm" onClick={undo} disabled={busy !== null}>
            {busy === "undo" && <Loader2 data-icon="inline-start" className="animate-spin" aria-hidden />}
            Undo last fix
          </Button>
        )}
        {canStart && status.synced && (
          <Button size="sm" onClick={start} disabled={busy !== null}>
            {busy === "start" && <Loader2 data-icon="inline-start" className="animate-spin" aria-hidden />}
            Fit structure to recording
          </Button>
        )}
      </div>
      {canStart && (
        <p className="text-muted-foreground text-xs">
          Counts the bars the record plays between line starts and removes or repeats whole bars so the sheet matches. Notes are only ever copied,
          never made up. Every lyric stays. Nothing changes until you accept.
        </p>
      )}

      {phase.kind === "saved" && (
        <p role="status" className="text-sm">
          <Check className="text-primary mr-1 inline size-4 align-[-3px]" aria-hidden />
          Saved.{phase.note ? ` ${phase.note}` : ""} Reloading the song…
        </p>
      )}

      {(phase.kind === "running" || (phase.kind === "failed" && Object.keys(steps).length > 0)) && <StepList steps={steps} failed={phase.kind === "failed"} />}
      {phase.kind === "running" && (
        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={() => discard(phase.id)} disabled={busy !== null}>
            Stop
          </Button>
        </div>
      )}

      {phase.kind === "failed" && (
        <ErrorAlert
          title="Couldn't fit the structure"
          message={phase.message}
          onRetry={phase.retryable && status.synced ? start : undefined}
          retryLabel="Try again"
          retrying={busy === "start"}
        />
      )}

      {phase.kind === "report" && (
        <StructureReportView
          report={phase.result.report}
          timing={phase.result.timing}
          resync={phase.result.resync}
          busy={busy}
          error={actionError}
          onAccept={() => accept(phase.result)}
          onDiscard={() => discard(phase.result.id)}
        />
      )}
      {phase.kind !== "report" && actionError && <ErrorAlert title="That didn't work" message={actionError} />}
    </section>
  );
}

function StepList({ steps, failed }: { steps: Partial<Record<StructureStep, StepEvent>>; failed: boolean }) {
  return (
    <ul className="grid gap-0.5" aria-label="Structure fit steps">
      {STEPS.map((id) => {
        const ev = steps[id];
        const status = ev ? (failed && ev.status === "running" ? "error" : ev.status) : "todo";
        return (
          <li key={id} data-status={status} className={cn("grid grid-cols-[20px_1fr_auto] items-start gap-2.5 rounded-md px-1 py-1.5", status === "todo" && "text-muted-foreground")}>
            <StepIcon status={status} />
            <div className="min-w-0">
              <div className={cn("text-sm", status === "running" && "font-medium")}>{ev?.label ?? STEP_LABELS[id]}</div>
              {ev?.detail && <small className="text-muted-foreground block text-xs break-words">{ev.detail}</small>}
            </div>
            <span className="text-muted-foreground pt-0.5 font-mono text-xs">{status === "running" ? "…" : ev?.ms !== undefined ? formatMs(ev.ms) : ""}</span>
          </li>
        );
      })}
    </ul>
  );
}

function StepIcon({ status }: { status: StepEvent["status"] | "todo" }) {
  const cls = "mt-px grid size-5 place-items-center rounded-full";
  if (status === "ok")
    return (
      <span className={cn(cls, "bg-primary text-primary-foreground")} aria-label="Done">
        <Check className="size-3" strokeWidth={3} aria-hidden />
      </span>
    );
  if (status === "running")
    return (
      <span className={cn(cls, "text-primary")} aria-label="In progress">
        <Loader2 className="size-4 animate-spin" aria-hidden />
      </span>
    );
  if (status === "warn")
    return (
      <span className={cn(cls, "bg-amber-500 text-xs font-bold text-white")} aria-label="Needs a check">
        !
      </span>
    );
  if (status === "error")
    return (
      <span className={cn(cls, "bg-destructive text-white")} aria-label="Failed">
        <X className="size-3" strokeWidth={3} aria-hidden />
      </span>
    );
  return <span className={cn(cls, "border-border border")} aria-label="Not started" />;
}

const secs = (s: number) => `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;

/** "cuts 24.6 s, holds 7.6 s" */
export function timingText(t: TimingTotals): string {
  return `cuts ${secs(t.cutSec)}, holds ${secs(t.holdSec)}`;
}

function ActionChip({ line }: { line: StructureReportLine }) {
  return (
    <span
      data-action={line.action}
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-px text-[11.5px] font-medium whitespace-nowrap",
        line.action === "add" && "border-primary text-primary",
        line.action === "remove" && "border-primary bg-primary text-primary-foreground",
        line.action === "match" && "border-border text-muted-foreground",
        line.action === "flagged" && "border-amber-500/60 text-amber-700 dark:text-amber-300",
      )}
    >
      {line.actionText}
    </span>
  );
}

type ReportViewProps = {
  report: StructureReport;
  timing: { before: TimingTotals; after: TimingTotals };
  resync: boolean;
  busy: string | null;
  error: string | null;
  onAccept: () => void;
  onDiscard: () => void;
};

export function StructureReportView({ report, timing, resync, busy, error, onAccept, onDiscard }: ReportViewProps) {
  const nothing = !report.summary.added && !report.summary.removed;
  return (
    <div className="grid gap-3">
      <div className="grid gap-0.5">
        <p className="text-sm font-medium" data-testid="structure-summary">
          {report.summary.text}
        </p>
        <p className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs" data-testid="structure-timing">
          <span>
            Synced playback now: <b className="text-foreground font-semibold">{timingText(timing.before)}</b>
          </span>
          {!nothing && (
            <span>
              With this: <b className="text-foreground font-semibold">{timingText(timing.after)}</b>
            </span>
          )}
        </p>
      </div>

      <div className="max-h-[420px] overflow-auto">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="text-muted-foreground border-border border-b text-left text-xs">
              <th className="px-2 py-1 font-medium">Line</th>
              <th className="px-2 py-1 font-medium">Bars, sheet → record</th>
              <th className="px-2 py-1 font-medium">Change</th>
              <th className="px-2 py-1 font-medium max-sm:hidden">Sure</th>
            </tr>
          </thead>
          <tbody>
            {report.lines.map((l) => (
              <tr key={`${l.section}:${l.line}`} data-flagged={l.flagged || undefined} className={cn("border-border border-b align-top", l.flagged && "bg-amber-500/10")}>
                <td className="px-2 py-1.5">
                  <span className="text-muted-foreground block text-[11.5px]">{l.sectionName}</span>
                  {l.preview}
                  {l.reason && <span className="block text-[11.5px] text-amber-700 dark:text-amber-300">{l.reason}</span>}
                </td>
                <td className="px-2 py-1.5 font-mono text-[12.5px] whitespace-nowrap">
                  {l.sheetBars === l.recordBars ? (
                    l.sheetBars
                  ) : (
                    <>
                      <s className="text-muted-foreground">{l.sheetBars}</s> → {l.recordBars}
                    </>
                  )}
                </td>
                <td className="px-2 py-1.5">
                  <ActionChip line={l} />
                </td>
                <td className="text-muted-foreground px-2 py-1.5 font-mono text-xs max-sm:hidden">{Math.round(l.confidence * 100)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-muted-foreground text-xs">
        Accepting backs up the song and its sync first{resync ? ", then works out the sync again for the new bars" : ". Re-sync afterwards to refresh timing"}. Undo
        last fix, here or on the rhythm card, puts them back.
      </p>

      {error && <ErrorAlert title="That didn't work" message={error} />}

      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onDiscard} disabled={busy !== null}>
          {busy === "discard" && <Loader2 data-icon="inline-start" className="animate-spin" aria-hidden />}
          Discard
        </Button>
        <Button onClick={onAccept} disabled={busy !== null || nothing}>
          {busy === "accept" && <Loader2 data-icon="inline-start" className="animate-spin" aria-hidden />}
          Accept
        </Button>
      </div>
    </div>
  );
}

export default StructureFitPanel;
