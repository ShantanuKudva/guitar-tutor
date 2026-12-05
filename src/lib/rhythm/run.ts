// Server-only: the "Fix rhythm from recording" pipeline (separate guitar → find notes → fit bars) and its files.
//   data/songs/<slug>/audio/<videoId>/guitar.wav, guitar.wav.json   the guitar stem (cached per video)
//   data/songs/<slug>/audio/<videoId>/onsets.json                    onsets and beats (cached)
//   data/songs/<slug>/audio/rhythm.json                              the result waiting for review
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { getSong, getSync } from "@/lib/song/store";
import type { Song } from "@/lib/song/schema";
import { audioRoot, exclusive, fmtElapsed, readVocalsInfo } from "@/lib/sync/run";
import { SyncError } from "@/lib/sync/youtube";
import { fitRhythm, recordClock } from "./fit";
import { createRhythmJob, emitRhythm, runningRhythmJobFor, type RhythmJob, type RhythmResult, type RhythmStep } from "./jobs";
import { detectOnsets, separateGuitar } from "./onsets";
import { rewriteSong } from "./rewrite";

export const NEEDS_SYNC = "Run Auto-sync first, so the app knows where each bar is in the record.";
export const NEEDS_AUDIO = "The record's audio isn't on this computer any more. Run Auto-sync again to download it.";
export const RHYTHM_FAILED = "Fixing the rhythm stopped unexpectedly. Try again in a moment.";

/** Fingerprint of a song, to tell whether song.json changed since a fit was made. */
export const songFingerprint = (song: Song) => createHash("sha1").update(JSON.stringify(song)).digest("hex");

const pendingFile = (slug: string) => path.join(audioRoot(slug), "rhythm.json");

export async function readRhythmPending(slug: string): Promise<RhythmResult | null> {
  try {
    return JSON.parse(await fs.readFile(pendingFile(slug), "utf8")) as RhythmResult;
  } catch {
    return null;
  }
}

async function writePending(result: RhythmResult): Promise<void> {
  const p = pendingFile(result.slug);
  await fs.mkdir(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(result) + "\n");
  await fs.rename(tmp, p);
}

/** Forgets the result waiting for review (only that one, when `id` is given). */
export async function clearRhythmPending(slug: string, id?: string): Promise<boolean> {
  const pending = await readRhythmPending(slug);
  if (!pending || (id && pending.id !== id)) return false;
  await fs.rm(pendingFile(slug), { force: true });
  return true;
}

/**
 * The downloaded record to listen to: the accepted Auto-sync's video, or else the newest download.
 * Null when no audio is on disk.
 */
export async function findRecording(slug: string): Promise<{ videoId: string; dir: string; file: string } | null> {
  const root = audioRoot(slug);
  const audioIn = async (dir: string) => {
    try {
      const f = (await fs.readdir(dir)).find((n) => /^audio\.(m4a|webm|opus|mp3|wav|ogg|aac)$/.test(n));
      return f ? path.join(dir, f) : null;
    } catch {
      return null;
    }
  };
  const accepted = (await readVocalsInfo(slug))?.videoId;
  if (accepted) {
    const file = await audioIn(path.join(root, accepted));
    if (file) return { videoId: accepted, dir: path.join(root, accepted), file };
  }
  let names: string[] = [];
  try {
    names = (await fs.readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory() && /^[A-Za-z0-9_-]{11}$/.test(d.name)).map((d) => d.name);
  } catch {
    return null;
  }
  let best: { videoId: string; dir: string; file: string; mtime: number } | null = null;
  for (const id of names) {
    const file = await audioIn(path.join(root, id));
    if (!file) continue;
    const mtime = (await fs.stat(file)).mtimeMs;
    if (!best || mtime > best.mtime) best = { videoId: id, dir: path.join(root, id), file, mtime };
  }
  return best && { videoId: best.videoId, dir: best.dir, file: best.file };
}

/** What a song needs before its rhythm can be fixed: null when ready, else the reason. */
export async function rhythmBlocker(slug: string): Promise<"needs_sync" | "needs_audio" | null> {
  if (!(await getSync(slug))) return "needs_sync";
  if (!(await findRecording(slug))) return "needs_audio";
  return null;
}

const HEARTBEAT_MS = 20_000;

/** Starts a fit for a song, or returns the one already running. */
export function startRhythmFix(slug: string): RhythmJob {
  const running = runningRhythmJobFor(slug);
  if (running) return running;
  const job = createRhythmJob(slug);
  void runRhythmFix(job);
  return job;
}

async function runRhythmFix(job: RhythmJob): Promise<void> {
  const { id, slug } = job;
  const signal = job.abort.signal;
  const started: Partial<Record<RhythmStep, number>> = {};
  let current: RhythmStep | null = null;
  let currentLabel = "";
  let lastSaid = Date.now();

  const say = (s: RhythmStep, status: "running" | "ok" | "warn" | "error", label: string, detail?: string, ms?: number) => {
    lastSaid = Date.now();
    emitRhythm(id, { type: "step", step: s, status, label, ...(detail ? { detail } : {}), ...(ms !== undefined ? { ms } : {}) });
  };
  const step = (s: RhythmStep, status: "running" | "ok" | "warn", label: string, detail?: string) => {
    if (status === "running") {
      started[s] = Date.now();
      current = s;
      currentLabel = label;
    } else if (current === s) current = null;
    say(s, status, label, detail, status !== "running" && started[s] ? Date.now() - started[s]! : undefined);
  };
  const detail = (text: string) => {
    if (current) say(current, "running", currentLabel, text);
  };
  const heartbeat = setInterval(() => {
    if (current && Date.now() - lastSaid >= HEARTBEAT_MS) detail(`Still working… ${fmtElapsed(Date.now() - (started[current] ?? Date.now()))}`);
  }, 5_000);
  heartbeat.unref?.();
  const waiting = () => detail("Waiting for another song's analysis to finish");

  try {
    const entry = await getSong(slug);
    if (!entry?.song) throw new SyncError("This song couldn't be opened, so its rhythm can't be fixed.", false);
    const song = entry.song;
    const sync = await getSync(slug);
    const clock = recordClock(song, sync);
    if (!clock) throw new SyncError(NEEDS_SYNC, false);
    const rec = await findRecording(slug);
    if (!rec) throw new SyncError(NEEDS_AUDIO, false);

    step("separate", "running", "Separating the guitar");
    const stem = await exclusive(
      () =>
        separateGuitar(rec.file, path.join(rec.dir, "guitar.wav"), {
          signal,
          onDownload: (d) => detail(`Downloading the guitar model, first time only (${Math.round(d.done / 1e6)} of ${Math.round(d.total / 1e6)} MB)`),
          onFallback: () => detail("The six-part split didn't work, so using everything but the vocals"),
        }),
      waiting,
    );
    if (stem) step("separate", stem.stem === "guitar" ? "ok" : "warn", stem.stem === "guitar" ? "Separated the guitar" : "Separated everything but the vocals", stem.cached ? "Saved from an earlier run" : undefined);
    else step("separate", "warn", "Couldn't separate the guitar", "Listening to the full mix instead, so expect fewer bars to change.");

    step("onsets", "running", "Finding the notes");
    const { analysis, cached } = await exclusive(
      () => detectOnsets(stem?.file ?? rec.file, path.join(rec.dir, stem ? "onsets.json" : "onsets-mix.json"), { signal, beatsAudio: rec.file }),
      waiting,
    );
    // the beat tracker may count eighths; show the tempo folded to the song's own beat
    let bpm = analysis.tempo;
    while (bpm > song.meta.bpm * 1.5) bpm /= 2;
    while (bpm && bpm < song.meta.bpm / 1.5) bpm *= 2;
    const heard = `${analysis.onsets.length} notes heard${bpm ? `, record at ${Math.round(bpm)} bpm` : ""}`;
    step("onsets", "ok", "Found the notes", cached ? `${heard}. Saved from an earlier run` : heard);

    step("fit", "running", "Fitting the bars");
    const fit = fitRhythm(song, clock, analysis);
    const { song: next, report } = rewriteSong(song, fit);
    step("fit", report.summary.flagged ? "warn" : "ok", "Fitted the bars", report.summary.text);

    const result: RhythmResult = {
      id,
      slug,
      videoId: rec.videoId,
      createdAt: new Date().toISOString(),
      report,
      song: next,
      base: songFingerprint(song),
      stem: stem?.stem ?? "mix",
    };
    if (signal.aborted) return;
    await writePending(result);
    emitRhythm(id, { type: "report", ...result });
    emitRhythm(id, { type: "done" });
  } catch (e) {
    if (signal.aborted) return;
    const friendly = e instanceof SyncError;
    if (!friendly) console.error(`[rhythm] ${slug} failed:`, e);
    else if (e.cause) console.error(`[rhythm] ${slug}: ${e.message}`, e.cause);
    if (current) say(current, "error", currentLabel);
    emitRhythm(id, { type: "error", message: friendly ? e.message : RHYTHM_FAILED, retryable: friendly ? e.retryable : true });
  } finally {
    clearInterval(heartbeat);
  }
}
