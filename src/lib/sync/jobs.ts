// Server-only: in-memory registry of Auto-sync jobs (same pattern as the import jobs). Lives on
// globalThis so it survives dev hot reload. A finished result is also saved to disk (see run.ts),
// so a review survives a server restart.
import { EventEmitter } from "node:events";
import { newId } from "@/lib/tutor/jobs";
import type { DriftReport, SyncFile } from "./align";

export type AutoSyncStep = "download" | "separate" | "transcribe" | "beats" | "align";
export type AutoSyncStepStatus = "running" | "ok" | "warn" | "error";

export type AutoSyncResult = {
  id: string;
  slug: string;
  url: string;
  videoId: string;
  title: string;
  createdAt: string;
  report: DriftReport;
  sync: SyncFile;
  /** Whether the vocals were separated (Demucs). Missing on results saved before separation existed. */
  vocals?: boolean;
  /** Length of the recording, seconds. */
  duration?: number;
};

export type AutoSyncEvent =
  | { type: "step"; step: AutoSyncStep; status: AutoSyncStepStatus; label: string; detail?: string; ms?: number }
  | ({ type: "report" } & AutoSyncResult)
  | { type: "error"; message: string; retryable: boolean }
  | { type: "done" };

export type AutoSyncJob = {
  id: string;
  slug: string;
  url: string;
  status: "running" | "ready" | "error";
  events: AutoSyncEvent[];
  emitter: EventEmitter;
  abort: AbortController;
  result?: AutoSyncResult;
  createdAt: number;
  endedAt?: number;
};

type Registry = Map<string, AutoSyncJob>;
const g = globalThis as typeof globalThis & { __gtAutoSyncJobs?: Registry };
const jobs: Registry = (g.__gtAutoSyncJobs ??= new Map());

const KEEP_FINISHED_MS = 6 * 60 * 60 * 1000;

function prune(now = Date.now()) {
  for (const [id, job] of jobs) if (job.endedAt && now - job.endedAt > KEEP_FINISHED_MS) jobs.delete(id);
}

export function createAutoSyncJob(slug: string, url: string): AutoSyncJob {
  prune();
  let id = newId();
  while (jobs.has(id)) id = newId();
  const emitter = new EventEmitter();
  emitter.setMaxListeners(50);
  const job: AutoSyncJob = { id, slug, url, status: "running", events: [], emitter, abort: new AbortController(), createdAt: Date.now() };
  jobs.set(id, job);
  return job;
}

export function getAutoSyncJob(id: string): AutoSyncJob | undefined {
  return jobs.get(id);
}

/** The running job for a song, if any. */
export function runningJobFor(slug: string): AutoSyncJob | undefined {
  for (const job of jobs.values()) if (job.slug === slug && job.status === "running") return job;
  return undefined;
}

export const isTerminal = (ev: AutoSyncEvent) => ev.type === "done" || ev.type === "error";

export function emitAutoSync(id: string, ev: AutoSyncEvent): void {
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
export function subscribeAutoSync(id: string, listener: (ev: AutoSyncEvent) => void): () => void {
  const job = jobs.get(id);
  if (!job) return () => {};
  for (const ev of job.events) listener(ev);
  if (job.endedAt) return () => {};
  const on = (ev: AutoSyncEvent) => {
    listener(ev);
    if (isTerminal(ev)) job.emitter.off("event", on);
  };
  job.emitter.on("event", on);
  return () => job.emitter.off("event", on);
}

/** Stops a running job and forgets it. */
export function deleteAutoSyncJob(id: string): void {
  const job = jobs.get(id);
  if (!job) return;
  job.abort.abort();
  job.endedAt ??= Date.now();
  job.emitter.removeAllListeners();
  jobs.delete(id);
}

/** Test helper. */
export function _resetAutoSyncJobs(): void {
  for (const id of [...jobs.keys()]) deleteAutoSyncJob(id);
}
