// Server-only: in-memory registry of "Fit structure to recording" jobs (same pattern as the Auto-sync jobs).
// Lives on globalThis so it survives dev hot reload. A finished result is also saved to disk (see run.ts).
import { EventEmitter } from "node:events";
import type { Song } from "@/lib/song/schema";
import { newId } from "@/lib/tutor/jobs";
import type { StructureReport, TimingTotals } from "./fit";

export type StructureStep = "read" | "measure" | "plan";
export type StructureStepStatus = "running" | "ok" | "warn" | "error";

export type StructureResult = {
  id: string;
  slug: string;
  /** The recording the sync and words came from, or null when none is on disk. */
  videoId: string | null;
  createdAt: string;
  report: StructureReport;
  /** The song with whole bars removed or repeated. Saved to song.json on Accept. */
  song: Song;
  /** Fingerprint of song.json when the plan was made; Accept refuses if the song changed since. */
  base: string;
  /** Cut and hold totals of synced playback, now and with the proposed song. */
  timing: { before: TimingTotals; after: TimingTotals };
  /** Whether Accept can re-derive sync.json from the record's cached words (no download). */
  resync: boolean;
};

export type StructureEvent =
  | { type: "step"; step: StructureStep; status: StructureStepStatus; label: string; detail?: string; ms?: number }
  | ({ type: "report" } & StructureResult)
  | { type: "error"; message: string; retryable: boolean }
  | { type: "done" };

export type StructureJob = {
  id: string;
  slug: string;
  status: "running" | "ready" | "error";
  events: StructureEvent[];
  emitter: EventEmitter;
  abort: AbortController;
  result?: StructureResult;
  createdAt: number;
  endedAt?: number;
};

type Registry = Map<string, StructureJob>;
const g = globalThis as typeof globalThis & { __gtStructureJobs?: Registry };
const jobs: Registry = (g.__gtStructureJobs ??= new Map());

const KEEP_FINISHED_MS = 6 * 60 * 60 * 1000;

function prune(now = Date.now()) {
  for (const [id, job] of jobs) if (job.endedAt && now - job.endedAt > KEEP_FINISHED_MS) jobs.delete(id);
}

export function createStructureJob(slug: string): StructureJob {
  prune();
  let id = newId();
  while (jobs.has(id)) id = newId();
  const emitter = new EventEmitter();
  emitter.setMaxListeners(50);
  const job: StructureJob = { id, slug, status: "running", events: [], emitter, abort: new AbortController(), createdAt: Date.now() };
  jobs.set(id, job);
  return job;
}

export const getStructureJob = (id: string): StructureJob | undefined => jobs.get(id);

export function runningStructureJobFor(slug: string): StructureJob | undefined {
  for (const job of jobs.values()) if (job.slug === slug && job.status === "running") return job;
  return undefined;
}

export const isTerminal = (ev: StructureEvent) => ev.type === "done" || ev.type === "error";

export function emitStructure(id: string, ev: StructureEvent): void {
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
export function subscribeStructure(id: string, listener: (ev: StructureEvent) => void): () => void {
  const job = jobs.get(id);
  if (!job) return () => {};
  for (const ev of job.events) listener(ev);
  if (job.endedAt) return () => {};
  const on = (ev: StructureEvent) => {
    listener(ev);
    if (isTerminal(ev)) job.emitter.off("event", on);
  };
  job.emitter.on("event", on);
  return () => job.emitter.off("event", on);
}

export function deleteStructureJob(id: string): void {
  const job = jobs.get(id);
  if (!job) return;
  job.abort.abort();
  job.endedAt ??= Date.now();
  job.emitter.removeAllListeners();
  jobs.delete(id);
}

/** Test helper. */
export function _resetStructureJobs(): void {
  for (const id of [...jobs.keys()]) deleteStructureJob(id);
}
