// Server-only: in-memory registry of "Fix rhythm from recording" jobs (same pattern as the Auto-sync jobs).
// Lives on globalThis so it survives dev hot reload. A finished result is also saved to disk (see run.ts).
import { EventEmitter } from "node:events";
import type { Song } from "@/lib/song/schema";
import { newId } from "@/lib/tutor/jobs";
import type { RhythmReport } from "./rewrite";

export type RhythmStep = "separate" | "onsets" | "fit";
export type RhythmStepStatus = "running" | "ok" | "warn" | "error";

export type RhythmResult = {
  id: string;
  slug: string;
  videoId: string;
  createdAt: string;
  report: RhythmReport;
  /** The song with the fitted riffs written in. Saved to song.json on Accept. */
  song: Song;
  /** Fingerprint of song.json when the fit was made; Accept refuses if the song changed since. */
  base: string;
  /** Where the notes were found: "guitar", "no_vocals" or "mix". */
  stem: string;
};

export type RhythmEvent =
  | { type: "step"; step: RhythmStep; status: RhythmStepStatus; label: string; detail?: string; ms?: number }
  | ({ type: "report" } & RhythmResult)
  | { type: "error"; message: string; retryable: boolean }
  | { type: "done" };

export type RhythmJob = {
  id: string;
  slug: string;
  status: "running" | "ready" | "error";
  events: RhythmEvent[];
  emitter: EventEmitter;
  abort: AbortController;
  result?: RhythmResult;
  createdAt: number;
  endedAt?: number;
};

type Registry = Map<string, RhythmJob>;
const g = globalThis as typeof globalThis & { __gtRhythmJobs?: Registry };
const jobs: Registry = (g.__gtRhythmJobs ??= new Map());

const KEEP_FINISHED_MS = 6 * 60 * 60 * 1000;

function prune(now = Date.now()) {
  for (const [id, job] of jobs) if (job.endedAt && now - job.endedAt > KEEP_FINISHED_MS) jobs.delete(id);
}

export function createRhythmJob(slug: string): RhythmJob {
  prune();
  let id = newId();
  while (jobs.has(id)) id = newId();
  const emitter = new EventEmitter();
  emitter.setMaxListeners(50);
  const job: RhythmJob = { id, slug, status: "running", events: [], emitter, abort: new AbortController(), createdAt: Date.now() };
  jobs.set(id, job);
  return job;
}

export const getRhythmJob = (id: string): RhythmJob | undefined => jobs.get(id);

export function runningRhythmJobFor(slug: string): RhythmJob | undefined {
  for (const job of jobs.values()) if (job.slug === slug && job.status === "running") return job;
  return undefined;
}

export const isTerminal = (ev: RhythmEvent) => ev.type === "done" || ev.type === "error";

export function emitRhythm(id: string, ev: RhythmEvent): void {
  const job = jobs.get(id);
  if (!job || job.endedAt) return;
  job.events.push(ev);
  if (ev.type === "report") {
    const { type: _type, ...result } = ev;
    void _type;
    job.result = result;
    job.status = "ready";
  }
  if (ev.type === "error") job.status = "error";
  if (isTerminal(ev)) job.endedAt = Date.now();
  job.emitter.emit("event", ev);
}

/** Replays the events so far, then delivers new ones. Returns an unsubscribe function. */
export function subscribeRhythm(id: string, listener: (ev: RhythmEvent) => void): () => void {
  const job = jobs.get(id);
  if (!job) return () => {};
  for (const ev of job.events) listener(ev);
  if (job.endedAt) return () => {};
  const on = (ev: RhythmEvent) => {
    listener(ev);
    if (isTerminal(ev)) job.emitter.off("event", on);
  };
  job.emitter.on("event", on);
  return () => job.emitter.off("event", on);
}

export function deleteRhythmJob(id: string): void {
  const job = jobs.get(id);
  if (!job) return;
  job.abort.abort();
  job.endedAt ??= Date.now();
  job.emitter.removeAllListeners();
  jobs.delete(id);
}

/** Test helper. */
export function _resetRhythmJobs(): void {
  for (const id of [...jobs.keys()]) deleteRhythmJob(id);
}
