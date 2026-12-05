// Server-only: runs tools/audio/onsets.py. `separate` (Demucs, .venv-demucs) splits the guitar out of the
// record; `detect` (librosa, .venv-audio) finds the note onsets and the beat grid in it.
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { demucsPythonPath, parseDownloadLine, pythonPath, TOOLS_MISSING, type ModelDownload } from "@/lib/sync/analyze";
import { SyncError, toolEnv } from "@/lib/sync/youtube";
import type { OnsetAnalysis } from "./fit";

export const ONSETS_FAILED = "Couldn't find the notes in the recording. Try again in a moment.";

const root = () => /* turbopackIgnore: true */ process.cwd();
export const onsetsScript = () => path.join(root(), "tools", "audio", "onsets.py");

/** True when `out` exists and is at least as new as every one of `inputs`. */
export async function fresh(out: string, inputs: string[]): Promise<boolean> {
  try {
    const o = await fs.stat(out);
    const ins = await Promise.all(inputs.map((f) => fs.stat(f)));
    return ins.every((i) => o.mtimeMs >= i.mtimeMs);
  } catch {
    return false;
  }
}

/** Runs a Python script, passing each stderr line to `onLine`. Rejects only when it can't start or is stopped. */
function runPython(python: string, args: string[], signal: AbortSignal | undefined, onLine: (line: string) => void): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(python, args, { env: { ...toolEnv(), PYTHONUNBUFFERED: "1" }, signal, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    let buf = "";
    child.stderr.setEncoding("utf8").on("data", (c: string) => {
      err += c;
      buf += c;
      const lines = buf.split(/\r?\n|\r/);
      buf = lines.pop() ?? "";
      for (const l of lines) if (l.trim()) onLine(l.trim());
    });
    child.on("error", (e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") reject(new SyncError(TOOLS_MISSING, false, e));
      else if (e.name === "AbortError") reject(new SyncError("Stopped.", true, e));
      else reject(new SyncError(ONSETS_FAILED, true, e));
    });
    child.on("close", (c) => resolve({ code: c, stderr: err }));
  });
}

export type GuitarStem = { file: string; cached: boolean; stem: "guitar" | "no_vocals" };

/**
 * Splits the guitar out of `audioFile` into `outFile` (mono WAV) with Demucs htdemucs_6s, falling back to
 * everything but the vocals. Optional: resolves null when Demucs isn't installed or fails (logged), so the
 * notes are then found in the full mix. Rejects only when stopped.
 */
export async function separateGuitar(
  audioFile: string,
  outFile: string,
  opts: { signal?: AbortSignal; onDownload?: (d: ModelDownload) => void; onFallback?: () => void } = {},
): Promise<GuitarStem | null> {
  const stemOf = async (): Promise<"guitar" | "no_vocals"> => {
    try {
      const j = JSON.parse(await fs.readFile(`${outFile}.json`, "utf8")) as { stem?: string };
      return j.stem === "no_vocals" ? "no_vocals" : "guitar";
    } catch {
      return "guitar";
    }
  };
  if (await fresh(outFile, [audioFile])) return { file: outFile, cached: true, stem: await stemOf() };
  try {
    await fs.access(demucsPythonPath());
  } catch {
    return null;
  }
  try {
    const { code, stderr } = await runPython(demucsPythonPath(), [onsetsScript(), "separate", audioFile, "--out", outFile], opts.signal, (l) => {
      const d = parseDownloadLine(l);
      if (d) opts.onDownload?.(d);
      else if (l === "fallback") opts.onFallback?.();
    });
    if (code !== 0) {
      console.error(`[rhythm] onsets.py separate exited ${code}:\n${stderr.slice(-3000)}`);
      return null;
    }
    await fs.access(outFile);
    return { file: outFile, cached: false, stem: await stemOf() };
  } catch (e) {
    if (opts.signal?.aborted) throw new SyncError("Stopped.", true, e);
    console.error("[rhythm] guitar separation failed:", e);
    return null;
  }
}

/** Checks the shape of onsets.py's output; throws a SyncError when it isn't usable. */
export function parseOnsets(json: string): OnsetAnalysis {
  let d: Partial<OnsetAnalysis>;
  try {
    d = JSON.parse(json) as Partial<OnsetAnalysis>;
  } catch (e) {
    throw new SyncError(ONSETS_FAILED, true, e);
  }
  const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
  if (!Array.isArray(d.onsets) || !Array.isArray(d.beats) || !num(d.duration)) throw new SyncError(ONSETS_FAILED, true);
  const onsets = d.onsets
    .filter((o) => o && num(o.t) && num(o.strength))
    .map((o) => ({ t: o.t, strength: o.strength, ...(Array.isArray(o.chroma) && o.chroma.length === 12 && o.chroma.every(num) ? { chroma: o.chroma } : {}) }));
  return { onsets, beats: d.beats.filter(num), tempo: num(d.tempo) ? d.tempo : 0, duration: d.duration, ...(typeof d.stem === "string" ? { stem: d.stem } : {}) };
}

/** Finds the onsets and beats, writing `outFile`. Reuses it when it is newer than its inputs. */
export async function detectOnsets(
  stemFile: string,
  outFile: string,
  opts: { signal?: AbortSignal; beatsAudio?: string } = {},
): Promise<{ analysis: OnsetAnalysis; cached: boolean }> {
  const inputs = [stemFile, onsetsScript(), ...(opts.beatsAudio ? [opts.beatsAudio] : [])];
  if (await fresh(outFile, inputs)) {
    try {
      return { analysis: parseOnsets(await fs.readFile(outFile, "utf8")), cached: true };
    } catch {
      // unreadable; detect again
    }
  }
  try {
    await fs.access(pythonPath());
  } catch {
    throw new SyncError(TOOLS_MISSING, false);
  }
  const args = [onsetsScript(), "detect", stemFile, "--out", outFile];
  if (opts.beatsAudio) args.push("--beats-audio", opts.beatsAudio);
  const { code, stderr } = await runPython(pythonPath(), args, opts.signal, () => {});
  if (code !== 0) {
    console.error(`[rhythm] onsets.py detect exited ${code}:\n${stderr.slice(-3000)}`);
    if (/ModuleNotFoundError|No module named/.test(stderr)) throw new SyncError(TOOLS_MISSING, false);
    throw new SyncError(ONSETS_FAILED, true);
  }
  return { analysis: parseOnsets(await fs.readFile(outFile, "utf8")), cached: false };
}
