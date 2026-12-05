"use client";

/*
 * "Fix rhythm from recording": listens to the guitar in the synced record and moves each riff note to the
 * 16th it is played on. Shows the steps live, then a per-bar report (now vs record on 16 steps) with
 * Accept (backs up and saves song.json, then reloads the page) or Discard. "Undo last fix" restores the
 * newest backup. Renders nothing for a song without a sync and without backups.
 */

import { Check, Loader2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ErrorAlert } from "@/components/app/ErrorAlert";
import { formatMs } from "@/components/app/ImportProgress";
import { Button } from "@/components/ui/button";
import { errorMessage, fetchJson, fetchOk, HttpError, isOffline, MESSAGES } from "@/lib/http";
import type { RhythmEvent, RhythmResult, RhythmStep } from "@/lib/rhythm/jobs";
import type { ReportBar, RhythmReport } from "@/lib/rhythm/rewrite";
import { cn } from "@/lib/utils";

const STEPS: readonly RhythmStep[] = ["separate", "onsets", "fit"];
const STEP_LABELS: Record<RhythmStep, string> = {
  separate: "Separating the guitar",
  onsets: "Finding the notes",
  fit: "Fitting the bars",
};

type StepEvent = Extract<RhythmEvent, { type: "step" }>;
type Status = { synced: boolean; running: { id: string } | null; pending: RhythmResult | null; versions: number };
type Phase =
  | { kind: "idle" }
  | { kind: "running"; id: string }
  | { kind: "failed"; id?: string; message: string; retryable: boolean }
  | { kind: "report"; result: RhythmResult }
  | { kind: "saved" };

export type RhythmFixPanelProps = {
  slug: string;
  /** Called after Accept or Undo saved song.json. Defaults to reloading the page. */
  onSaved?: () => void;
  className?: string;
};

const base = (slug: string) => `/api/songs/${encodeURIComponent(slug)}/rhythm`;
const reload = () => window.location.reload();

export function RhythmFixPanel({ slug, onSaved = reload, className }: RhythmFixPanelProps) {
  const [status, setStatus] = useState<Status | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [stepLog, setStepLog] = useState<{ id: string; steps: Partial<Record<RhythmStep, StepEvent>> }>({ id: "", steps: {} });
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
      let ev: RhythmEvent;
      try {
        ev = JSON.parse(msg.data) as RhythmEvent;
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
      setPhase({ kind: "failed", id: runningId, message: isOffline() ? MESSAGES.offline : "Lost touch with the rhythm fix before it finished. Try again to pick it up.", retryable: true });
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

  const accept = async (result: RhythmResult) => {
    setBusy("accept");
    setActionError(null);
    try {
      await fetchJson(`${base(slug)}/${encodeURIComponent(result.id)}/accept`, { method: "POST" });
      setPhase({ kind: "saved" });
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
    <section aria-label="Fix rhythm from recording" className={cn("bg-card border-border grid gap-3 rounded-[calc(var(--radius)+2px)] border px-4 py-3.5", className)}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="font-display text-[17px] font-bold">Rhythm from the record</h2>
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
            Fix rhythm from recording
          </Button>
        )}
      </div>
      {canStart && (
        <p className="text-muted-foreground text-xs">
          Listens to the guitar in the synced record and moves each note to the 16th it is played on. Frets and chords stay the same. Nothing
          changes until you accept.
        </p>
      )}

      {phase.kind === "saved" && (
        <p role="status" className="text-sm">
          <Check className="text-primary mr-1 inline size-4 align-[-3px]" aria-hidden />
          Saved. Reloading the song…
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
          title="Couldn't fix the rhythm"
          message={phase.message}
          onRetry={phase.retryable && status.synced ? start : undefined}
          retryLabel="Try again"
          retrying={busy === "start"}
        />
      )}

      {phase.kind === "report" && (
        <RhythmReportView
          report={phase.result.report}
          stem={phase.result.stem}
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

function StepList({ steps, failed }: { steps: Partial<Record<RhythmStep, StepEvent>>; failed: boolean }) {
  return (
    <ul className="grid gap-0.5" aria-label="Rhythm fix steps">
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

/** Why a bar was left alone, for people. */
export function flagText(b: ReportBar): string {
  if (b.reason === "not_in_record") return "This bar wasn't found in the record. Left as written.";
  if (b.reason === "no_room") return "The record's timing would put two notes on one string side by side, which the tab can't show. Left as written.";
  return `Only ${Math.round(b.confidence * 100)}% of the notes were heard. Left as written.`;
}

/** 16 dots, the ones in `steps` filled. */
export function StepDots({ steps, length = 16, tone, label }: { steps: number[]; length?: number; tone: "before" | "after"; label: string }) {
  const on = new Set(steps);
  return (
    <div role="img" aria-label={`${label}: ${steps.length ? `steps ${steps.join(", ")}` : "no notes"}`} className="grid h-2.5 gap-px" style={{ gridTemplateColumns: `repeat(${length}, minmax(0, 1fr))` }}>
      {Array.from({ length }, (_, i) => (
        <i
          key={i}
          data-on={on.has(i) || undefined}
          className={cn(
            "m-auto block rounded-full",
            on.has(i) ? cn("size-2", tone === "after" ? "bg-primary" : "bg-muted-foreground") : cn("size-1.5", i % 4 === 0 ? "bg-muted-foreground/45" : "bg-muted-foreground/20"),
          )}
        />
      ))}
    </div>
  );
}

type ReportViewProps = {
  report: RhythmReport;
  stem: string;
  busy: string | null;
  error: string | null;
  onAccept: () => void;
  onDiscard: () => void;
};

export function RhythmReportView({ report, stem, busy, error, onAccept, onDiscard }: ReportViewProps) {
  const nothing = report.summary.changed === 0;
  return (
    <div className="grid gap-3">
      <div className="grid gap-0.5">
        <p className="text-sm font-medium" data-testid="rhythm-summary">
          {report.summary.text}
        </p>
        <p className="text-muted-foreground text-xs">
          Grey dots are where the notes are now, coloured dots where the record plays them. Highlighted bars change.
          {stem === "mix" ? " The guitar couldn't be separated, so this listened to the full mix." : ""}
        </p>
      </div>

      <div className="grid max-h-[480px] gap-3 overflow-auto pr-1">
        {report.riffs.map((r) => (
          <div key={r.id} className="grid gap-1.5">
            <h3 className="text-[13px] font-semibold">{r.name}</h3>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-1.5" aria-label={`${r.name} bars`}>
              {r.bars.map((b) => (
                <li
                  key={b.bar}
                  data-changed={b.changed || undefined}
                  data-flagged={b.flagged || undefined}
                  className={cn(
                    "bg-background grid gap-[3px] rounded-(--radius) border px-2 py-1.5",
                    b.changed && "border-primary ring-primary ring-1",
                    b.flagged && "border-amber-500/50 bg-amber-500/10",
                  )}
                >
                  <div className="flex justify-between gap-1.5 text-xs">
                    <b className="font-semibold">
                      Bar {b.bar + 1} · {b.chord}
                    </b>
                    <span className="text-muted-foreground font-mono">{Math.round(b.confidence * 100)}%</span>
                  </div>
                  <div className="grid grid-cols-[38px_1fr] items-center gap-1">
                    <span className="text-muted-foreground text-[10.5px]">Now</span>
                    <StepDots steps={b.before} tone="before" label="Now" />
                  </div>
                  <div className="grid grid-cols-[38px_1fr] items-center gap-1">
                    <span className="text-muted-foreground text-[10.5px]">Record</span>
                    <StepDots steps={b.wanted ?? b.after} tone="after" label="Record" />
                  </div>
                  {b.flagged ? (
                    <span className="text-[11.5px] font-medium text-amber-700 dark:text-amber-300">{flagText(b)}</span>
                  ) : b.changed ? (
                    <span className="text-primary text-xs">Changes</span>
                  ) : (
                    <span className="text-muted-foreground text-xs">Already right</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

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

export default RhythmFixPanel;
