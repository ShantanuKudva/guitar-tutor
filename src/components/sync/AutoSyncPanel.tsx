"use client";

/*
 * Auto-sync from YouTube: paste a link (or pick a suggestion), watch the steps, then review the drift
 * report and Accept (writes sync.json) or Discard. Self-contained: it talks to /api/songs/[slug]/autosync
 * and reports back through onAccepted. Nothing is written to sync.json before Accept.
 */

import { Check, Loader2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ErrorAlert } from "@/components/app/ErrorAlert";
import { formatMs } from "@/components/app/ImportProgress";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { errorMessage, fetchJson, fetchOk, HttpError, isOffline, MESSAGES } from "@/lib/http";
import type { Song } from "@/lib/song/schema";
import type { DriftReport, ReportLine, SyncFile } from "@/lib/sync/align";
import type { AutoSyncEvent, AutoSyncResult, AutoSyncStep } from "@/lib/sync/jobs";
import { cn } from "@/lib/utils";
import { looksLikeYouTube, songSeconds, VideoSuggestions } from "./VideoSuggestions";

export { looksLikeYouTube };

export type { DriftReport, SyncFile };

const STEPS: readonly AutoSyncStep[] = ["download", "separate", "transcribe", "beats", "align"];
const STEP_LABELS: Record<AutoSyncStep, string> = {
  download: "Downloading the audio",
  separate: "Separating the vocals",
  transcribe: "Finding the words",
  beats: "Finding the beat",
  align: "Matching lines to the record",
};


type StepEvent = Extract<AutoSyncEvent, { type: "step" }>;
type Phase =
  | { kind: "idle" }
  | { kind: "running"; id: string }
  | { kind: "failed"; id?: string; message: string; retryable: boolean }
  | { kind: "report"; result: AutoSyncResult }
  | { kind: "accepted"; sync: SyncFile; bpm?: number; vocals?: boolean };

export type AutoSyncPanelProps = {
  slug: string;
  song: Song;
  /** Follow this run on mount (e.g. from `?autosync=<id>` after an import). */
  initialJobId?: string;
  /** Called after Accept wrote sync.json. `bpm` is set when "Use the record's tempo" was ticked. */
  onAccepted?: (sync: SyncFile, bpm?: number) => void;
  /** Called after Discard. */
  onDiscarded?: () => void;
  className?: string;
};

const base = (slug: string) => `/api/songs/${encodeURIComponent(slug)}/autosync`;

export function AutoSyncPanel({ slug, song, initialJobId, onAccepted, onDiscarded, className }: AutoSyncPanelProps) {
  const [url, setUrl] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>(initialJobId ? { kind: "running", id: initialJobId } : { kind: "idle" });
  // steps belong to one run; a new run starts with an empty list
  const [stepLog, setStepLog] = useState<{ id: string; steps: Partial<Record<AutoSyncStep, StepEvent>> }>({ id: "", steps: {} });
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"accept" | "discard" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [useTempo, setUseTempo] = useState(false);
  const [lastUrl, setLastUrl] = useState("");

  // pick up a run in progress or a result waiting for review
  useEffect(() => {
    if (initialJobId) return;
    let live = true;
    fetchJson<{ running: { id: string; url: string } | null; pending: AutoSyncResult | null }>(base(slug))
      .then((s) => {
        if (!live || !s) return;
        setPhase((p) => {
          if (p.kind !== "idle") return p;
          if (s.running) {
            setLastUrl(s.running.url);
            return { kind: "running", id: s.running.id };
          }
          if (s.pending) {
            setLastUrl(s.pending.url);
            return { kind: "report", result: s.pending };
          }
          return p;
        });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [slug, initialJobId]);

  const runningId = phase.kind === "running" ? phase.id : null;
  useEffect(() => {
    if (!runningId) return;
    const es = new EventSource(`${base(slug)}/${encodeURIComponent(runningId)}/events`);
    let finished = false;
    es.onmessage = (msg: MessageEvent<string>) => {
      let ev: AutoSyncEvent;
      try {
        ev = JSON.parse(msg.data) as AutoSyncEvent;
      } catch {
        return;
      }
      if (ev.type === "step")
        setStepLog((log) => ({ id: runningId, steps: { ...(log.id === runningId ? log.steps : {}), [ev.step]: ev } }));
      else if (ev.type === "report") {
        finished = true;
        const { type: _t, ...result } = ev;
        void _t;
        setLastUrl(result.url);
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
      setPhase({
        kind: "failed",
        id: runningId,
        message: isOffline() ? MESSAGES.offline : "Lost touch with Auto-sync before it finished. Try again to pick it up.",
        retryable: true,
      });
    };
    return () => {
      finished = true;
      es.close();
    };
  }, [slug, runningId]);

  const start = useCallback(
    async (link: string) => {
      setStartError(null);
      if (!looksLikeYouTube(link)) {
        setStartError("That isn't a YouTube link. Paste a youtube.com or youtu.be address.");
        return;
      }
      setStarting(true);
      try {
        const { id } = await fetchJson<{ id: string }>(base(slug), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: link.trim() }),
        });
        setLastUrl(link.trim());
        setPhase({ kind: "running", id });
      } catch (e) {
        setStartError(errorMessage(e));
      } finally {
        setStarting(false);
      }
    },
    [slug],
  );

  const chosen = url.trim() || picked || "";
  const runId = phase.kind === "running" ? phase.id : phase.kind === "failed" ? phase.id : undefined;
  const steps = runId && stepLog.id === runId ? stepLog.steps : {};

  const accept = async (result: AutoSyncResult) => {
    setBusy("accept");
    setActionError(null);
    try {
      const body = await fetchJson<{ sync: SyncFile; bpm?: number; vocals?: boolean }>(`${base(slug)}/${encodeURIComponent(result.id)}/accept`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ useRecordTempo: useTempo }),
      });
      setPhase({ kind: "accepted", sync: body.sync, bpm: body.bpm, vocals: body.vocals });
      onAccepted?.(body.sync, body.bpm);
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
      if (id) {
        await fetchOk(`${base(slug)}/${encodeURIComponent(id)}`, { method: "DELETE" }).catch((e) => {
          if (!(e instanceof HttpError && e.status === 404)) throw e;
        });
      }
      setPhase({ kind: "idle" });
      onDiscarded?.();
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-label="Auto-sync from YouTube" className={cn("grid gap-3", className)}>
      {(phase.kind === "idle" || phase.kind === "failed" || phase.kind === "accepted") && (
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (chosen) void start(chosen);
          }}
        >
          <Label htmlFor={`autosync-url-${slug}`}>YouTube link to the song</Label>
          <div className="flex gap-2">
            <Input
              id={`autosync-url-${slug}`}
              type="url"
              inputMode="url"
              placeholder="https://www.youtube.com/watch?v=..."
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="bg-background"
            />
            <Button type="submit" disabled={!chosen || starting}>
              {starting && <Loader2 data-icon="inline-start" className="animate-spin" aria-hidden />}
              Analyse
            </Button>
          </div>
          {!url.trim() && (
            <div className="grid gap-1.5">
              <span className="text-muted-foreground text-xs">Or pick a recording:</span>
              <VideoSuggestions
                artist={song.meta.artist}
                title={song.meta.title}
                seconds={songSeconds(song)}
                selected={picked}
                onSelect={setPicked}
                onResults={(r) => setPicked((p) => p ?? r.find((x) => x.official)?.url ?? null)}
              />
            </div>
          )}
          {startError && <ErrorAlert title="Couldn't start Auto-sync" message={startError} />}
          <p className="text-muted-foreground text-xs">
            The audio is downloaded and analysed on this computer. Nothing changes until you accept the result.
          </p>
        </form>
      )}

      {phase.kind === "accepted" && (
        <p role="status" className="text-sm">
          <Check className="text-primary mr-1 inline size-4 align-[-3px]" aria-hidden />
          Saved. Playback now follows the record
          {phase.bpm ? `, and the record's tempo is ${phase.bpm} bpm` : ""}.
          {phase.vocals ? " The record's vocals can now play along with the guitar." : ""}
        </p>
      )}

      {(phase.kind === "running" || (phase.kind === "failed" && Object.keys(steps).length > 0)) && (
        <StepList steps={steps} failed={phase.kind === "failed"} />
      )}
      {phase.kind === "running" && (
        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={() => discard(phase.id)} disabled={busy !== null}>
            Stop
          </Button>
        </div>
      )}

      {phase.kind === "failed" && (
        <ErrorAlert
          title="Auto-sync didn't finish"
          message={phase.message}
          onRetry={phase.retryable && lastUrl ? () => start(lastUrl) : undefined}
          retryLabel="Try again"
          retrying={starting}
        />
      )}

      {phase.kind === "report" && (
        <DriftReportView
          result={phase.result}
          useTempo={useTempo}
          onUseTempo={setUseTempo}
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

function StepList({ steps, failed }: { steps: Partial<Record<AutoSyncStep, StepEvent>>; failed: boolean }) {
  return (
    <ul className="grid gap-0.5" aria-label="Auto-sync steps">
      {STEPS.map((id) => {
        const ev = steps[id];
        const status = ev ? (failed && ev.status === "running" ? "error" : ev.status) : "todo";
        return (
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
              <div className={cn("text-sm", status === "running" && "font-medium")}>{ev?.label ?? STEP_LABELS[id]}</div>
              {ev?.detail && <small className="text-muted-foreground block text-xs break-words">{ev.detail}</small>}
            </div>
            <span className="text-muted-foreground pt-0.5 font-mono text-xs">
              {status === "running" ? "…" : ev?.ms !== undefined ? formatMs(ev.ms) : ""}
            </span>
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

/** m:ss.s */
export function formatSeconds(s: number): string {
  const sign = s < 0 ? "-" : "";
  const a = Math.abs(s);
  const m = Math.floor(a / 60);
  return `${sign}${m}:${(a - m * 60).toFixed(1).padStart(4, "0")}`;
}

export function formatDrift(d: number): string {
  if (Math.abs(d) < 0.05) return "0.0 s";
  return `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} s`;
}

/** "+120 ms", "−40 ms", or "" when the line wasn't snapped. */
export function formatSnap(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "";
  if (ms === 0) return "0 ms";
  return `${ms > 0 ? "+" : "−"}${Math.abs(ms)} ms`;
}

export function driftTone(d: number): "ok" | "near" | "far" {
  const a = Math.abs(d);
  return a < 0.5 ? "ok" : a < 2 ? "near" : "far";
}

const TONE_CLASS = {
  ok: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  near: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  far: "bg-destructive/15 text-destructive",
} as const;

function lineLabel(l: ReportLine): string {
  if (l.status === "instrumental") return "Instrumental, placed by the music";
  return l.lyricPreview ? `${l.lyricPreview}…` : "";
}

type DriftReportViewProps = {
  result: AutoSyncResult;
  useTempo: boolean;
  onUseTempo: (v: boolean) => void;
  busy: "accept" | "discard" | null;
  error: string | null;
  onAccept: () => void;
  onDiscard: () => void;
};

export function DriftReportView({ result, useTempo, onUseTempo, busy, error, onAccept, onDiscard }: DriftReportViewProps) {
  const { report } = result;
  const recordBpm = Math.round(report.lineTempo ?? report.tempo);
  return (
    <div className="grid gap-3">
      <div className="grid gap-0.5">
        <p className="text-sm font-medium" data-testid="autosync-summary">
          {report.summary.text}
        </p>
        <p className="text-muted-foreground text-xs">
          {result.title ? `From “${result.title}”. ` : ""}
          {report.summary.score}% of the words were heard. Max drift {report.summary.maxDrift.toFixed(1)} s.
        </p>
        {result.vocals === false && (
          <p className="text-muted-foreground text-xs" data-testid="autosync-no-vocals">
            Vocals aren&apos;t available for this song, so playback will be guitar only.
          </p>
        )}
      </div>

      <div className="max-h-[360px] overflow-auto rounded-md border">
        <table className="w-full text-sm" aria-label="Line timings">
          <thead className="bg-muted/60 text-muted-foreground sticky top-0 text-left text-xs">
            <tr>
              <th className="px-2 py-1.5 font-medium">Section</th>
              <th className="px-2 py-1.5 font-medium">First words</th>
              <th className="px-2 py-1.5 font-medium whitespace-nowrap">App → record</th>
              <th className="px-2 py-1.5 font-medium">Drift</th>
              <th className="px-2 py-1.5 font-medium whitespace-nowrap">Snapped to beat</th>
              <th className="px-2 py-1.5 text-right font-medium">Match</th>
            </tr>
          </thead>
          <tbody>
            {report.lines.map((l) => (
              <tr
                key={`${l.section}:${l.line}`}
                data-flagged={l.flagged || undefined}
                className={cn("border-t", l.flagged && "bg-amber-500/10")}
              >
                <td className="text-muted-foreground px-2 py-1.5 text-xs whitespace-nowrap">{l.sectionName}</td>
                <td className={cn("max-w-[220px] truncate px-2 py-1.5", l.status === "instrumental" && "text-muted-foreground italic")}>
                  {lineLabel(l)}
                  {l.flagged && <span className="ml-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">check</span>}
                </td>
                <td className="px-2 py-1.5 font-mono text-xs whitespace-nowrap">
                  {formatSeconds(l.appStart)} → {formatSeconds(l.recordStart)}
                </td>
                <td className="px-2 py-1.5">
                  <span className={cn("rounded-full px-1.5 py-0.5 font-mono text-xs whitespace-nowrap", TONE_CLASS[driftTone(l.drift)])}>
                    {formatDrift(l.drift)}
                  </span>
                </td>
                <td className="text-muted-foreground px-2 py-1.5 font-mono text-xs whitespace-nowrap">{formatSnap(l.snapMs)}</td>
                <td className="text-muted-foreground px-2 py-1.5 text-right font-mono text-xs">
                  {l.status === "instrumental" ? "" : `${Math.round(l.confidence * 100)}%`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <label className="flex items-center gap-2 text-sm">
        <Switch checked={useTempo} onCheckedChange={onUseTempo} aria-label="Use the record's tempo" />
        Use the record&apos;s tempo ({recordBpm} bpm instead of {report.songBpm})
      </label>

      {error && <ErrorAlert title="That didn't work" message={error} />}

      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onDiscard} disabled={busy !== null}>
          {busy === "discard" && <Loader2 data-icon="inline-start" className="animate-spin" aria-hidden />}
          Discard
        </Button>
        <Button onClick={onAccept} disabled={busy !== null}>
          {busy === "accept" && <Loader2 data-icon="inline-start" className="animate-spin" aria-hidden />}
          Accept
        </Button>
      </div>
    </div>
  );
}

export default AutoSyncPanel;
