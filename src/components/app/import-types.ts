import type { Song } from "@/lib/song/schema";

// Client side of the import API contract (routes live in src/app/api/import/**).

export type ImportStepId = "save" | "read" | "build" | "lesson";
export type ImportStepStatus = "running" | "ok" | "warn" | "error";

export type ImportStepEvent = {
  type: "step";
  step: ImportStepId;
  status: ImportStepStatus;
  label: string;
  detail?: string;
  ms?: number;
};

export type ImportDraft = {
  song: Song;
  lesson: string;
  warnings: string[];
  /** Guitar Pro / MusicXML files with several tracks: the track the song was built from. */
  track?: string;
  /** The user's notes for Claude, when they gave any. */
  notes?: string;
  /** What Claude changed because of the notes. */
  notesApplied?: string[];
  /** Guitar Pro / MusicXML: the notes were not used because the file is exact. */
  notesIgnored?: boolean;
};
export type ImportDraftEvent = { type: "draft" } & ImportDraft;
export type ImportFailure = { message: string; retryable: boolean };
export type ImportErrorEvent = { type: "error" } & ImportFailure;
export type ImportDoneEvent = { type: "done" };

export type ImportEvent =
  ImportStepEvent | ImportDraftEvent | ImportErrorEvent | ImportDoneEvent;

export const IMPORT_STEPS: readonly ImportStepId[] = [
  "save",
  "read",
  "build",
  "lesson",
];

/** Shown before the server reports a step. */
export const DEFAULT_STEP_LABELS: Record<ImportStepId, string> = {
  save: "Saving the source",
  read: "Reading the sheet",
  build: "Building the song",
  lesson: "Writing the lesson",
};
