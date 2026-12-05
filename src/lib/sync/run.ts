// Server-only: the Auto-sync pipeline (download → separate → transcribe → beats → align) and its files on disk.
//   data/songs/<slug>/audio/<videoId>/audio.m4a, meta.json, analysis.json   cached per video
//   data/songs/<slug>/audio/<videoId>/vocals.m4a, analysis-vocals.json          when Demucs is installed
//   data/songs/<slug>/audio/autosync.json                                      the result waiting for review
//   data/songs/<slug>/audio/vocals.m4a, vocals.json                            the accepted recording's vocals
import fs from "node:fs/promises";
import path from "node:path";
import { dataRoot, getSong, isValidSlug } from "@/lib/song/store";
import { alignSong } from "./align";
import { analyzeAudio, separateVocals, type ModelDownload } from "./analyze";
import { createAutoSyncJob, emitAutoSync, runningJobFor, type AutoSyncJob, type AutoSyncResult, type AutoSyncStep } from "./jobs";
import { downloadAudio, parseYouTubeUrl, SyncError } from "./youtube";

export const VOCALS_UNAVAILABLE = "Vocals aren't available for this song";
export const SERVER_FAILED = "Auto-sync stopped unexpectedly. Try again in a moment.";

export function audioRoot(slug: string): string {
  if (!isValidSlug(slug)) throw new Error(`invalid slug "${slug}"`);
  return path.join(dataRoot(), "songs", slug, "audio");
}
const pendingFile = (slug: string) => path.join(audioRoot(slug), "autosync.json");

/** The result waiting for review, or null. */
export async function readPending(slug: string): Promise<AutoSyncResult | null> {
  try {
    return JSON.parse(await fs.readFile(pendingFile(slug), "utf8")) as AutoSyncResult;
  } catch {
    return null;
  }
}

async function writePending(result: AutoSyncResult): Promise<void> {
  const p = pendingFile(result.slug);
  await fs.mkdir(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(result, null, 2) + "\n");
  await fs.rename(tmp, p);
}

/** Deletes one video's download, stems and analysis, unless it is the recording of the accepted sync. */
export async function removeVideoAudio(slug: string, videoId: string): Promise<void> {
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return;
  if ((await readVocalsInfo(slug))?.videoId === videoId) return;
  await fs.rm(path.join(audioRoot(slug), videoId), { recursive: true, force: true });
}

/** Forgets the review. With `removeAudio`, also deletes that video's audio (see removeVideoAudio). */
export async function clearPending(slug: string, opts: { id?: string; removeAudio?: boolean } = {}): Promise<boolean> {
  const pending = await readPending(slug);
  if (!pending || (opts.id && pending.id !== opts.id)) return false;
  await fs.rm(pendingFile(slug), { force: true });
  if (opts.removeAudio) await removeVideoAudio(slug, pending.videoId);
  return true;
}

// ---------- the accepted recording's vocals (played by the player along with the guitar) ----------

export type VocalsInfo = { videoId: string; url: string; title: string; duration: number; acceptedAt: string };

export const vocalsFile = (slug: string) => path.join(audioRoot(slug), "vocals.m4a");
const vocalsInfoFile = (slug: string) => path.join(audioRoot(slug), "vocals.json");

export async function readVocalsInfo(slug: string): Promise<VocalsInfo | null> {
  try {
    return JSON.parse(await fs.readFile(vocalsInfoFile(slug), "utf8")) as VocalsInfo;
  } catch {
    return null;
  }
}

/** Whether audio/vocals.m4a exists, and the recording's length in seconds (null when unknown). */
export async function vocalsStatus(slug: string): Promise<{ vocals: boolean; duration: number | null }> {
  const has = await fs.access(vocalsFile(slug)).then(
    () => true,
    () => false,
  );
  const info = has ? await readVocalsInfo(slug) : null;
  return { vocals: has, duration: info?.duration || null };
}

/**
 * After Accept: the accepted recording's vocals become audio/vocals.m4a (a copy of the per-video stem).
 * When that recording has no vocals stem, any older vocals are removed, since they'd follow another record.
 */
export async function adoptVocals(result: AutoSyncResult): Promise<boolean> {
  const stem = path.join(audioRoot(result.slug), result.videoId, "vocals.m4a");
  const dest = vocalsFile(result.slug);
  const ok = result.vocals && (await fs.access(stem).then(() => true, () => false));
  if (!ok) {
    await fs.rm(dest, { force: true });
    await fs.rm(vocalsInfoFile(result.slug), { force: true });
    return false;
  }
  const tmp = `${dest}.${process.pid}.tmp`;
  await fs.copyFile(stem, tmp);
  await fs.rename(tmp, dest);
  const info: VocalsInfo = { videoId: result.videoId, url: result.url, title: result.title, duration: result.duration ?? result.report.duration, acceptedAt: new Date().toISOString() };
  await fs.writeFile(vocalsInfoFile(result.slug), JSON.stringify(info, null, 2) + "\n");
  return true;
}

function fmtDuration(s: number): string {
  if (!s) return "";
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.round(s % 60)).padStart(2, "0")}`;
}

/** "12s", "1m 05s" */
export function fmtElapsed(ms: number): string {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

const gb = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);

/** "Downloading the speech model, first time only (1.1 of 1.6 GB)" */
export function modelDownloadText(which: "speech" | "vocals", d: ModelDownload): string {
  const unit = d.total >= 1e9 ? (b: number) => (b / 1e9).toFixed(1) : (b: number) => String(Math.round(b / 1e6));
  return `Downloading the ${which} model, first time only (${unit(d.done)} of ${gb(d.total)})`;
}

// ---------- one heavy analysis at a time ----------
// Whisper and Demucs each want most of a 16 GB machine, so runs queue behind each other.
const g = globalThis as typeof globalThis & { __gtAnalysisQueue?: Promise<void> };

/** Runs `fn` after every earlier queued call has finished. `onWait` is called if it has to wait. */
export async function exclusive<T>(fn: () => Promise<T>, onWait?: () => void): Promise<T> {
  const prev = g.__gtAnalysisQueue ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((r) => (release = r));
  g.__gtAnalysisQueue = prev.then(() => mine);
  const timer = setTimeout(() => onWait?.(), 50);
  try {
    await prev;
    clearTimeout(timer);
    return await fn();
  } finally {
    clearTimeout(timer);
    release();
  }
}

/** Shows "Still working… 40s" on the running step when nothing else has been said for this long. */
const HEARTBEAT_MS = 20_000;

/** Starts Auto-sync for a song. Reuses the running job when it is for the same link. */
export function startAutoSync(slug: string, url: string): AutoSyncJob {
  const running = runningJobFor(slug);
  if (running && running.url === url) return running;
  if (running) running.abort.abort();
  const job = createAutoSyncJob(slug, url);
  void runAutoSync(job);
  return job;
}

async function runAutoSync(job: AutoSyncJob): Promise<void> {
  const { id, slug, url } = job;
  const signal = job.abort.signal;
  const started: Partial<Record<AutoSyncStep, number>> = {};
  let current: AutoSyncStep | null = null;
  let currentLabel = "";
  let lastSaid = Date.now();

  const say = (s: AutoSyncStep, status: "running" | "ok" | "warn" | "error", label: string, detail?: string, ms?: number) => {
    lastSaid = Date.now();
    emitAutoSync(id, { type: "step", step: s, status, label, ...(detail ? { detail } : {}), ...(ms !== undefined ? { ms } : {}) });
  };
  const step = (s: AutoSyncStep, status: "running" | "ok" | "warn", label: string, detail?: string) => {
    if (status === "running") {
      started[s] = Date.now();
      current = s;
      currentLabel = label;
    } else if (current === s) current = null;
    say(s, status, label, detail, status !== "running" && started[s] ? Date.now() - started[s]! : undefined);
  };
  /** A new detail line for the running step. */
  const detail = (text: string) => {
    if (current) say(current, "running", currentLabel, text);
  };
  const heartbeat = setInterval(() => {
    if (current && Date.now() - lastSaid >= HEARTBEAT_MS) {
      detail(`Still working… ${fmtElapsed(Date.now() - (started[current] ?? Date.now()))}`);
    }
  }, 5_000);
  heartbeat.unref?.();
  const waiting = () => detail("Waiting for another song's analysis to finish");

  try {
    const link = parseYouTubeUrl(url);
    if (!link) throw new SyncError("That isn't a YouTube link. Paste a youtube.com or youtu.be address.", false);
    const entry = await getSong(slug);
    if (!entry?.song) throw new SyncError("This song couldn't be opened, so it can't be synced.", false);
    const song = entry.song;
    const dir = path.join(audioRoot(slug), link.id);

    step("download", "running", "Downloading the audio");
    let lastPct = -10;
    const dl = await downloadAudio(link.url, dir, signal, (p) => {
      if (p.percent === undefined || p.percent - lastPct < 5) return;
      lastPct = p.percent;
      detail(`${Math.round(p.percent)}%`);
    });
    const what = [dl.title, fmtDuration(dl.duration)].filter(Boolean).join(" · ");
    step("download", "ok", dl.cached ? "Using the audio downloaded earlier" : "Downloaded the audio", what || undefined);

    step("separate", "running", "Separating the vocals");
    const vocals = await exclusive(
      () => separateVocals(dl.file, path.join(dir, "vocals.m4a"), { signal, onDownload: (d) => detail(modelDownloadText("vocals", d)) }),
      waiting,
    );
    if (vocals) step("separate", "ok", "Separated the vocals", vocals.cached ? "Saved from an earlier run" : undefined);
    else step("separate", "warn", VOCALS_UNAVAILABLE, "Auto-sync carries on with the full mix.");

    step("transcribe", "running", "Finding the words");
    // Whisper hears words better on the vocals alone; the beat is found in the full mix
    const { analysis, cached } = await exclusive(
      () =>
        analyzeAudio(vocals?.file ?? dl.file, path.join(dir, vocals ? "analysis-vocals.json" : "analysis.json"), {
          signal,
          beatsAudio: vocals ? dl.file : undefined,
          onDownload: (d) => detail(modelDownloadText("speech", d)),
          onStage: (s) => {
            if (s === "transcribing") detail("Listening to the record");
            if (s === "beats") {
              step("transcribe", "ok", "Found the words");
              step("beats", "running", "Finding the beat");
            }
          },
        }),
      waiting,
    );
    if (cached) {
      step("transcribe", "ok", "Found the words", "Saved from an earlier run");
      step("beats", "running", "Finding the beat");
    } else if (current === "transcribe") {
      step("transcribe", "ok", "Found the words");
      step("beats", "running", "Finding the beat");
    }
    step("beats", "ok", "Found the beat", `${Math.round(analysis.tempo)} bpm, ${analysis.words.length} words heard`);

    step("align", "running", "Matching lines to the record");
    const { sync, report } = alignSong(song, analysis);
    step("align", report.summary.flagged ? "warn" : "ok", "Matched lines to the record", report.summary.text);

    const result: AutoSyncResult = {
      id,
      slug,
      url: link.url,
      videoId: link.id,
      title: dl.title,
      createdAt: new Date().toISOString(),
      report,
      sync,
      vocals: !!vocals,
      duration: dl.duration || analysis.duration,
    };
    if (signal.aborted) return;
    await writePending(result);
    emitAutoSync(id, { type: "report", ...result });
    emitAutoSync(id, { type: "done" });
  } catch (e) {
    if (signal.aborted) return;
    const friendly = e instanceof SyncError;
    if (!friendly) console.error(`[autosync] ${slug} failed:`, e);
    else if (e.cause) console.error(`[autosync] ${slug}: ${e.message}`, e.cause);
    if (current) say(current, "error", currentLabel);
    emitAutoSync(id, { type: "error", message: friendly ? e.message : SERVER_FAILED, retryable: friendly ? e.retryable : true });
  } finally {
    clearInterval(heartbeat);
  }
}
