// Server-only: in-memory registry of import jobs. Lives on globalThis so it survives dev hot reload.
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import type { Instrument, Song } from "@/lib/song/schema";

/** notes: what the user hears on the record ("Notes for Claude"), trimmed, at most 2000 characters. */
export type ImportInput =
  | { kind: "url"; url: string; instrument?: Instrument; notes?: string }
  | { kind: "file"; fileName: string; data: Buffer; instrument?: Instrument; notes?: string };

export type StepName = "save" | "read" | "build" | "lesson";
export type StepStatus = "running" | "ok" | "warn" | "error";

export type Draft = {
  song: Song;
  lesson: string;
  warnings: string[];
  /** Guitar Pro / MusicXML imports from files with several tracks: the track the song was built from. */
  track?: string;
  /** The user's notes for Claude, when they gave any. */
  notes?: string;
  /** What Claude changed because of the notes (from save_song's notesApplied). */
  notesApplied?: string[];
  /** Guitar Pro / MusicXML: the notes were not used because the file is exact. */
  notesIgnored?: boolean;
};

export type ImportEvent =
  | { type: "step"; step: StepName; status: StepStatus; label: string; detail?: string; ms?: number }
  | ({ type: "draft" } & Draft)
  | { type: "error"; message: string; retryable: boolean }
  | { type: "done" };

export type JobStatus = "running" | "draft" | "error" | "saved";

export interface Job {
  id: string;
  input: ImportInput;
  status: JobStatus;
  events: ImportEvent[];
  emitter: EventEmitter;
  draft?: Draft;
  abort: AbortController;
  createdAt: number;
  endedAt?: number;
}

type Registry = Map<string, Job>;
const g = globalThis as typeof globalThis & { __gtImportJobs?: Registry };
const jobs: Registry = (g.__gtImportJobs ??= new Map());

/** Finished jobs are forgotten after this long (their files stay on disk). */
const KEEP_FINISHED_MS = 60 * 60 * 1000;

const ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

export function newId(length = 12): string {
  const bytes = randomBytes(length);
  let s = "";
  for (const b of bytes) s += ALPHABET[b % ALPHABET.length];
  return s;
}

function prune(now = Date.now()) {
  for (const [id, job] of jobs) {
    if (job.endedAt && now - job.endedAt > KEEP_FINISHED_MS) jobs.delete(id);
  }
}

export function createJob(input: ImportInput): string {
  prune();
  let id = newId();
  while (jobs.has(id)) id = newId();
  const emitter = new EventEmitter();
  emitter.setMaxListeners(50);
  jobs.set(id, {
    id,
    input,
    status: "running",
    events: [],
    emitter,
    abort: new AbortController(),
    createdAt: Date.now(),
  });
  return id;
}

export function getJob(id: string): Job | undefined {
  return jobs.get(id);
}

export const isTerminal = (ev: ImportEvent) => ev.type === "done" || ev.type === "error";

/** Appends to the job's log and notifies subscribers. Ignored after the job ended or was deleted. */
export function emit(id: string, ev: ImportEvent): void {
  const job = jobs.get(id);
  if (!job || job.endedAt) return;
  job.events.push(ev);
  if (ev.type === "draft") {
    const draft: Draft & { type?: string } = { ...ev };
    delete draft.type;
    job.draft = draft;
    job.status = "draft";
  }
  if (ev.type === "error") job.status = "error";
  if (isTerminal(ev)) job.endedAt = Date.now();
  job.emitter.emit("event", ev);
}

/**
 * Replays the events so far, then delivers new ones. Returns an unsubscribe function.
 * The listener is removed automatically after a terminal event.
 */
export function subscribe(id: string, listener: (ev: ImportEvent) => void): () => void {
  const job = jobs.get(id);
  if (!job) return () => {};
  for (const ev of job.events) listener(ev);
  if (job.endedAt) return () => {};
  const on = (ev: ImportEvent) => {
    listener(ev);
    if (isTerminal(ev)) job.emitter.off("event", on);
  };
  job.emitter.on("event", on);
  return () => job.emitter.off("event", on);
}

export function markSaved(id: string): void {
  const job = jobs.get(id);
  if (job) {
    job.status = "saved";
    job.endedAt ??= Date.now();
  }
}

/** Aborts a running job and forgets it. */
export function deleteJob(id: string): void {
  const job = jobs.get(id);
  if (!job) return;
  job.abort.abort();
  job.endedAt ??= Date.now();
  job.emitter.removeAllListeners();
  jobs.delete(id);
}

/** Test helper. */
export function _resetJobs(): void {
  for (const id of [...jobs.keys()]) deleteJob(id);
}
