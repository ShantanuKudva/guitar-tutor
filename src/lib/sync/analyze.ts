// Server-only: runs tools/audio/analyze.py (mlx-whisper + librosa) on a downloaded recording.
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { SyncError, toolEnv } from "./youtube";

/** What analyze.py writes. Times are seconds from the start of the recording. */
export type Analysis = {
  duration: number;
  tempo: number;
  beats: number[];
  words: { w: string; start: number; end: number }[];
};

export type AnalyzeStage = "loading" | "model" | "transcribing" | "beats" | "done";
/** A model download in progress (first run only): bytes done and total. */
export type ModelDownload = { done: number; total: number };

/** "download 123 456" → {done, total}; anything else → null. */
export function parseDownloadLine(line: string): ModelDownload | null {
  const m = line.match(/^download (\d+) (\d+)$/);
  if (!m) return null;
  const total = Number(m[2]);
  return total > 0 ? { done: Math.min(Number(m[1]), total), total } : null;
}

export const TOOLS_MISSING =
  "The audio tools aren't set up yet. Follow the setup steps in docs/autosync.md to create .venv-audio, then try again.";
export const ANALYSIS_FAILED = "Couldn't analyse the recording. Try again, or try another upload of the song.";
export const NO_WORDS = "No singing was found in that recording. Check it's the right video, then try again.";

const root = () => /* turbopackIgnore: true */ process.cwd();
export const pythonPath = () => process.env.GT_AUDIO_PYTHON ?? path.join(root(), ".venv-audio", "bin", "python");
export const scriptPath = () => path.join(root(), "tools", "audio", "analyze.py");
export const separatePath = () => path.join(root(), "tools", "audio", "separate.py");
/** Demucs lives in its own Python 3.12 venv (it doesn't install on 3.15). */
export const demucsPythonPath = () => process.env.GT_DEMUCS_PYTHON ?? path.join(root(), ".venv-demucs", "bin", "python");

/** True when `out` exists and is at least as new as every one of `inputs`. */
async function fresh(out: string, inputs: string[]): Promise<boolean> {
  try {
    const o = await fs.stat(out);
    const ins = await Promise.all(inputs.map((f) => fs.stat(f)));
    return ins.every((i) => o.mtimeMs >= i.mtimeMs);
  } catch {
    return false;
  }
}

/** Runs a script in .venv-audio, passing each stderr line to `onLine`. Rejects only when it can't start. */
function runPython(
  python: string,
  args: string[],
  signal: AbortSignal | undefined,
  onLine: (line: string) => void,
): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(python, args, {
      env: { ...toolEnv(), PYTHONUNBUFFERED: "1" },
      signal,
      stdio: ["ignore", "ignore", "pipe"],
    });
    let err = "";
    let buf = "";
    child.stderr.setEncoding("utf8").on("data", (c: string) => {
      err += c;
      buf += c;
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? "";
      for (const l of lines) onLine(l.trim());
    });
    child.on("error", (e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") reject(new SyncError(TOOLS_MISSING, false, e));
      else if (e.name === "AbortError") reject(new SyncError("Stopped.", true, e));
      else reject(new SyncError(ANALYSIS_FAILED, true, e));
    });
    child.on("close", (c) => resolve({ code: c, stderr: err }));
  });
}

/**
 * Splits the vocals out of the recording with Demucs (tools/audio/separate.py) into `outFile` (.m4a).
 * Optional: resolves null when Demucs isn't installed or fails (logged), so Auto-sync carries on without.
 * Rejects only when stopped.
 */
export async function separateVocals(
  audioFile: string,
  outFile: string,
  opts: { signal?: AbortSignal; onDownload?: (d: ModelDownload) => void } = {},
): Promise<{ file: string; cached: boolean } | null> {
  if (await fresh(outFile, [audioFile])) return { file: outFile, cached: true };
  try {
    await fs.access(demucsPythonPath());
  } catch {
    return null;
  }
  try {
    const { code, stderr } = await runPython(demucsPythonPath(), [separatePath(), audioFile, "--out", outFile], opts.signal, (l) => {
      const d = parseDownloadLine(l);
      if (d) opts.onDownload?.(d);
    });
    if (code !== 0) {
      console.error(`[autosync] separate.py exited ${code}:\n${stderr.slice(-3000)}`);
      return null;
    }
    await fs.access(outFile);
    return { file: outFile, cached: false };
  } catch (e) {
    if (opts.signal?.aborted) throw new SyncError("Stopped.", true, e);
    console.error("[autosync] vocal separation failed:", e);
    return null;
  }
}

/** Checks the shape of analyze.py's output; throws a SyncError when it isn't usable. */
export function parseAnalysis(json: string): Analysis {
  let d: Partial<Analysis>;
  try {
    d = JSON.parse(json) as Partial<Analysis>;
  } catch (e) {
    throw new SyncError(ANALYSIS_FAILED, true, e);
  }
  const num = (x: unknown) => typeof x === "number" && Number.isFinite(x);
  if (!num(d.duration) || !num(d.tempo) || !Array.isArray(d.beats) || !Array.isArray(d.words)) {
    throw new SyncError(ANALYSIS_FAILED, true);
  }
  const words = d.words.filter((w) => w && typeof w.w === "string" && num(w.start) && num(w.end));
  return { duration: d.duration!, tempo: d.tempo!, beats: d.beats.filter(num), words };
}

/**
 * Runs the analysis, writing `outFile`. `onStage` gets each progress line analyze.py prints.
 * Reuses `outFile` when it is already there and newer than the audio.
 */
export async function analyzeAudio(
  audioFile: string,
  outFile: string,
  opts: {
    signal?: AbortSignal;
    language?: string;
    onStage?: (s: AnalyzeStage) => void;
    onDownload?: (d: ModelDownload) => void;
    beatsAudio?: string;
  } = {},
): Promise<{ analysis: Analysis; cached: boolean }> {
  const inputs = [audioFile, ...(opts.beatsAudio ? [opts.beatsAudio] : [])];
  if (await fresh(outFile, inputs)) {
    try {
      return { analysis: parseAnalysis(await fs.readFile(outFile, "utf8")), cached: true };
    } catch {
      // unreadable; analyse again
    }
  }
  try {
    await fs.access(pythonPath());
  } catch {
    throw new SyncError(TOOLS_MISSING, false);
  }

  const args = [scriptPath(), audioFile, "--out", outFile, "--language", opts.language ?? "en"];
  if (opts.beatsAudio) args.push("--beats-audio", opts.beatsAudio);
  const { code, stderr } = await runPython(pythonPath(), args, opts.signal, (s) => {
    const d = parseDownloadLine(s);
    if (d) opts.onDownload?.(d);
    else if (s === "loading" || s === "model" || s === "transcribing" || s === "beats" || s === "done") opts.onStage?.(s);
  });
  if (code !== 0) {
    console.error(`[autosync] analyze.py exited ${code}:\n${stderr.slice(-3000)}`);
    if (/ModuleNotFoundError|No module named/.test(stderr)) throw new SyncError(TOOLS_MISSING, false);
    throw new SyncError(ANALYSIS_FAILED, true);
  }
  const analysis = parseAnalysis(await fs.readFile(outFile, "utf8"));
  if (!analysis.words.length) throw new SyncError(NO_WORDS, false);
  return { analysis, cached: false };
}
