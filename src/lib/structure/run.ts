// Server-only: the "Fit structure to recording" job (read sync → measure bars → plan edits) and its files.
//   data/songs/<slug>/audio/structure.json   the result waiting for review
// It reads what Auto-sync and the rhythm fix already cached for the accepted recording, never downloads:
//   data/songs/<slug>/audio/<videoId>/analysis-vocals.json or analysis.json   words and beats (Auto-sync)
//   data/songs/<slug>/audio/<videoId>/onsets.json                             beats (rhythm fix), preferred
import fs from "node:fs/promises";
import path from "node:path";
import { songFingerprint, findRecording } from "@/lib/rhythm/run";
import { parseOnsets } from "@/lib/rhythm/onsets";
import type { SongSync } from "@/lib/music/sync";
import type { Song } from "@/lib/song/schema";
import { getSong, getSync } from "@/lib/song/store";
import { alignSong, type AlignInput } from "@/lib/sync/align";
import { parseAnalysis } from "@/lib/sync/analyze";
import { audioRoot, readVocalsInfo } from "@/lib/sync/run";
import { SyncError } from "@/lib/sync/youtube";
import { measureSegments, planStructure, timingTotals } from "./fit";
import { createStructureJob, emitStructure, runningStructureJobFor, type StructureJob, type StructureResult, type StructureStep } from "./jobs";

export const NEEDS_SYNC = "Run Auto-sync first, so the app knows where each line starts in the record.";
export const STRUCTURE_FAILED = "Fitting the structure stopped unexpectedly. Try again in a moment.";
export const RESYNC_HINT = "Re-sync to refresh timing.";

const pendingFile = (slug: string) => path.join(audioRoot(slug), "structure.json");

export async function readStructurePending(slug: string): Promise<StructureResult | null> {
  try {
    return JSON.parse(await fs.readFile(pendingFile(slug), "utf8")) as StructureResult;
  } catch {
    return null;
  }
}

async function writePending(result: StructureResult): Promise<void> {
  const p = pendingFile(result.slug);
  await fs.mkdir(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(result) + "\n");
  await fs.rename(tmp, p);
}

/** Forgets the result waiting for review (only that one, when `id` is given). */
export async function clearStructurePending(slug: string, id?: string): Promise<boolean> {
  const pending = await readStructurePending(slug);
  if (!pending || (id && pending.id !== id)) return false;
  await fs.rm(pendingFile(slug), { force: true });
  return true;
}

export type RecordAnalysis = { videoId: string | null; words: AlignInput | null; beats: number[] | null };

const readJson = async <T>(file: string, parse: (text: string) => T): Promise<T | null> => {
  try {
    return parse(await fs.readFile(file, "utf8"));
  } catch {
    return null;
  }
};

/**
 * What's cached for the accepted recording (or else the newest download): Auto-sync's words and beats,
 * and the rhythm fix's beats. Nothing is downloaded or analysed here.
 */
export async function readRecordAnalysis(slug: string): Promise<RecordAnalysis> {
  const videoId = (await readVocalsInfo(slug))?.videoId ?? (await findRecording(slug))?.videoId ?? null;
  if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return { videoId: null, words: null, beats: null };
  const dir = path.join(audioRoot(slug), videoId);
  const words = (await readJson(path.join(dir, "analysis-vocals.json"), parseAnalysis)) ?? (await readJson(path.join(dir, "analysis.json"), parseAnalysis));
  const onsets = await readJson(path.join(dir, "onsets.json"), parseOnsets);
  const beats = onsets?.beats.length ? onsets.beats : words?.beats.length ? words.beats : null;
  return { videoId, words: words?.words.length ? words : null, beats };
}

/**
 * sync.json for a song whose bars changed: Auto-sync's alignment re-run on the cached words when there are
 * any, else null (the old sync still points at the right lines, since lyrics are kept).
 */
export function resyncFor(song: Song, words: AlignInput | null): SongSync | null {
  if (!words) return null;
  return alignSong(song, words).sync;
}

/** Starts a fit for a song, or returns the one already running. */
export function startStructureFit(slug: string): StructureJob {
  const running = runningStructureJobFor(slug);
  if (running) return running;
  const job = createStructureJob(slug);
  void runStructureFit(job);
  return job;
}

async function runStructureFit(job: StructureJob): Promise<void> {
  const { id, slug } = job;
  const signal = job.abort.signal;
  const started: Partial<Record<StructureStep, number>> = {};
  let current: StructureStep | null = null;
  let currentLabel = "";
  const step = (s: StructureStep, status: "running" | "ok" | "warn", label: string, detail?: string) => {
    if (status === "running") {
      started[s] = Date.now();
      current = s;
      currentLabel = label;
    } else if (current === s) current = null;
    const ms = status !== "running" && started[s] ? Date.now() - started[s]! : undefined;
    emitStructure(id, { type: "step", step: s, status, label, ...(detail ? { detail } : {}), ...(ms !== undefined ? { ms } : {}) });
  };

  try {
    step("read", "running", "Reading the sync");
    const entry = await getSong(slug);
    if (!entry?.song) throw new SyncError("This song couldn't be opened, so its structure can't be fitted.", false);
    const song = entry.song;
    const sync = await getSync(slug);
    if (!sync || !sync.lines.length) throw new SyncError(NEEDS_SYNC, false);
    const rec = await readRecordAnalysis(slug);
    const lineConfidence = rec.words ? alignSong(song, rec.words).report.lines : undefined;
    const have = [`${sync.lines.length} synced lines`, rec.beats ? "the record's beat" : "", rec.words ? "the words heard" : ""].filter(Boolean);
    step("read", rec.words ? "ok" : "warn", "Read the sync", rec.words ? `Using ${have.join(", ")}` : `Using ${have.join(", ")}. The record's words aren't saved, so line matches can't be checked.`);
    if (signal.aborted) return;

    step("measure", "running", "Measuring bars on the record");
    const input = { song, sync, beats: rec.beats ?? undefined, lineConfidence };
    const m = measureSegments(input);
    const bpm = Math.round(song.meta.bpm / m.overall);
    step("measure", "ok", "Measured bars on the record", `${m.segments.length} stretches between line starts, record at about ${bpm} bpm`);
    if (signal.aborted) return;

    step("plan", "running", "Planning the edits");
    const plan = planStructure(input);
    const nextSync = resyncFor(plan.song, rec.words) ?? sync;
    const timing = { before: timingTotals(song, sync), after: timingTotals(plan.song, nextSync) };
    step("plan", plan.report.summary.flagged ? "warn" : "ok", "Planned the edits", plan.report.summary.text);

    const result: StructureResult = {
      id,
      slug,
      videoId: rec.videoId,
      createdAt: new Date().toISOString(),
      report: plan.report,
      song: plan.song,
      base: songFingerprint(song),
      timing,
      resync: !!rec.words,
    };
    if (signal.aborted) return;
    await writePending(result);
    emitStructure(id, { type: "report", ...result });
    emitStructure(id, { type: "done" });
  } catch (e) {
    if (signal.aborted) return;
    const friendly = e instanceof SyncError;
    if (!friendly) console.error(`[structure] ${slug} failed:`, e);
    if (current) emitStructure(id, { type: "step", step: current, status: "error", label: currentLabel });
    emitStructure(id, { type: "error", message: friendly ? e.message : STRUCTURE_FAILED, retryable: friendly ? e.retryable : true });
  }
}
