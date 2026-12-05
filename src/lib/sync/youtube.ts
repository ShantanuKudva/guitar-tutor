// Server-only: YouTube links, search and audio download through yt-dlp (personal, local use only).
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

/** A failure with a sentence written for people. `retryable` says whether trying again could help. */
export class SyncError extends Error {
  constructor(
    message: string,
    readonly retryable = true,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = "SyncError";
  }
}

export const YT_DLP_MISSING = "Auto-sync needs yt-dlp. Install yt-dlp with `brew install yt-dlp`, then try again.";
export const YT_UNAVAILABLE = "That video isn't available. Check the link, or try another upload of the song.";
export const YT_NETWORK = "Couldn't reach YouTube. Check your connection and try again.";
export const YT_BOT_CHECK = "YouTube asked for a sign-in. Update yt-dlp with `brew upgrade yt-dlp`, then try again.";
export const YT_TOO_LONG = "That video is over 20 minutes long. Use a link to just the song.";
export const YT_FFMPEG_MISSING = "Auto-sync needs ffmpeg. Install it with `brew install ffmpeg`, then try again.";
export const YT_FAILED = "The download didn't work. Try again, or update yt-dlp with `brew upgrade yt-dlp`.";
export const YT_SEARCH_FAILED = "Couldn't search YouTube right now. Paste a link instead.";

export const MAX_VIDEO_SECONDS = 20 * 60;

const ID_RE = /^[A-Za-z0-9_-]{11}$/;
const HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtu.be"]);

export type YouTubeLink = { id: string; url: string };

/**
 * Accepts youtube.com (watch, shorts, embed, live), music.youtube.com and youtu.be links.
 * Returns the video id and a clean watch URL (playlist and tracking parameters dropped), or null.
 */
export function parseYouTubeUrl(raw: string): YouTubeLink | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase();
  if (!HOSTS.has(host)) return null;
  let id: string | null = null;
  if (host.endsWith("youtu.be")) id = u.pathname.split("/")[1] ?? null;
  else if (u.pathname === "/watch") id = u.searchParams.get("v");
  else {
    const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?#]+)/);
    id = m?.[1] ?? null;
  }
  if (!id || !ID_RE.test(id)) return null;
  return { id, url: `https://www.youtube.com/watch?v=${id}` };
}

export const isYouTubeUrl = (raw: string) => parseYouTubeUrl(raw) !== null;

/** PATH with Homebrew's folders added, so a server started from an IDE still finds yt-dlp and ffmpeg. */
export function toolEnv(): NodeJS.ProcessEnv {
  const extra = ["/opt/homebrew/bin", "/usr/local/bin"];
  const parts = (process.env.PATH ?? "").split(":").filter(Boolean);
  for (const p of extra) if (!parts.includes(p)) parts.push(p);
  return { ...process.env, PATH: parts.join(":") };
}

const ytDlp = () => process.env.GT_YT_DLP ?? "yt-dlp";

/** Sorts yt-dlp's stderr into a sentence for people. */
export function friendlyYtDlpError(stderr: string): SyncError {
  const s = stderr;
  if (/does not pass filter/i.test(s)) return new SyncError(YT_TOO_LONG, false);
  if (/not a bot|confirm you.?re not|cookies-from-browser/i.test(s)) return new SyncError(YT_BOT_CHECK, true);
  if (/video unavailable|private video|not available|has been removed|members-only|confirm your age|account .* terminated|incomplete youtube id|is not a valid url/i.test(s))
    return new SyncError(YT_UNAVAILABLE, false);
  if (/ffmpeg|ffprobe/i.test(s) && /not found|could not find/i.test(s)) return new SyncError(YT_FFMPEG_MISSING, false);
  if (/unable to download|getaddrinfo|name or service|nodename nor servname|timed out|connection (reset|refused)|network is unreachable|HTTP Error 5\d\d|SSL/i.test(s))
    return new SyncError(YT_NETWORK, true);
  return new SyncError(YT_FAILED, true);
}

type RunResult = { code: number | null; stdout: string; stderr: string };

/** Runs yt-dlp. `onLine` gets each stdout/stderr line as it arrives. Rejects with SyncError when it can't start. */
function runYtDlp(args: string[], signal?: AbortSignal, onLine?: (line: string) => void): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new SyncError("Stopped.", true));
    const child = spawn(ytDlp(), args, { env: toolEnv(), signal, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let buf = "";
    const feed = (chunk: string) => {
      if (!onLine) return;
      buf += chunk;
      const lines = buf.split(/\r?\n|\r/);
      buf = lines.pop() ?? "";
      for (const l of lines) if (l.trim()) onLine(l);
    };
    child.stdout.setEncoding("utf8").on("data", (c: string) => {
      stdout += c;
      feed(c);
    });
    child.stderr.setEncoding("utf8").on("data", (c: string) => {
      stderr += c;
      feed(c);
    });
    child.on("error", (e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") reject(new SyncError(YT_DLP_MISSING, false, e));
      else if (e.name === "AbortError") reject(new SyncError("Stopped.", true, e));
      else reject(new SyncError(YT_FAILED, true, e));
    });
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

export type DownloadResult = { file: string; id: string; title: string; duration: number; cached: boolean };
export type DownloadProgress = { percent?: number; line: string };

const META_PREFIX = "__GT__";

/**
 * Downloads the audio of a YouTube video as `<destDir>/audio.m4a` (skipped when it is already there).
 * Title and duration come back from yt-dlp's --print; a cached download reads them from meta.json.
 */
export async function downloadAudio(
  url: string,
  destDir: string,
  signal?: AbortSignal,
  onProgress?: (p: DownloadProgress) => void,
): Promise<DownloadResult> {
  const link = parseYouTubeUrl(url);
  if (!link) throw new SyncError("That isn't a YouTube link. Paste a youtube.com or youtu.be address.", false);
  await fs.mkdir(destDir, { recursive: true });
  const file = path.join(destDir, "audio.m4a");
  const metaFile = path.join(destDir, "meta.json");
  try {
    await fs.access(file);
    const meta = JSON.parse(await fs.readFile(metaFile, "utf8")) as { title?: string; duration?: number };
    return { file, id: link.id, title: meta.title ?? "", duration: meta.duration ?? 0, cached: true };
  } catch {
    // not downloaded yet
  }

  const args = [
    "-x",
    "--audio-format",
    "m4a",
    "--no-playlist",
    "--newline",
    "--progress",
    "--match-filter",
    `duration <= ${MAX_VIDEO_SECONDS}`,
    "--print",
    `after_move:${META_PREFIX}%(id)s\t%(duration)s\t%(title)s`,
    "-o",
    path.join(destDir, "audio.%(ext)s"),
    link.url,
  ];
  let meta: { title: string; duration: number } | null = null;
  const res = await runYtDlp(args, signal, (line) => {
    if (line.startsWith(META_PREFIX)) {
      const [, duration, ...title] = line.slice(META_PREFIX.length).split("\t");
      meta = { title: title.join("\t"), duration: Number(duration) || 0 };
      return;
    }
    const m = line.match(/\[download\]\s+([\d.]+)%/);
    onProgress?.({ line, percent: m ? Number(m[1]) : undefined });
  });
  if (res.code !== 0) {
    console.error(`[autosync] yt-dlp exited ${res.code}:\n${res.stderr.slice(-2000)}`);
    throw friendlyYtDlpError(res.stderr);
  }
  if (/does not pass filter/i.test(res.stdout + res.stderr)) throw new SyncError(YT_TOO_LONG, false);
  try {
    await fs.access(file);
  } catch {
    console.error(`[autosync] yt-dlp finished but ${file} is missing:\n${res.stderr.slice(-2000)}`);
    throw new SyncError(YT_FAILED, true);
  }
  const m = (meta as { title: string; duration: number } | null) ?? { title: "", duration: 0 };
  await fs.writeFile(metaFile, JSON.stringify({ id: link.id, url: link.url, ...m }, null, 2) + "\n");
  return { file, id: link.id, title: m.title, duration: m.duration, cached: false };
}

// ---------- search ----------

export type YouTubeResult = {
  id: string;
  url: string;
  title: string;
  channel: string;
  /** Seconds; 0 when YouTube didn't say. */
  duration: number;
  thumbnail?: string;
  /** True when the channel looks like the artist's own (name, VEVO or "- Topic"). */
  official?: boolean;
};

type FlatEntry = {
  id?: string;
  title?: string;
  channel?: string;
  uploader?: string;
  duration?: number | null;
  thumbnails?: { url?: string; width?: number }[];
};

/** Turns `yt-dlp --flat-playlist -J` output into results. Entries without an id are dropped. */
export function parseSearchJson(json: string): YouTubeResult[] {
  let data: { entries?: FlatEntry[] };
  try {
    data = JSON.parse(json) as { entries?: FlatEntry[] };
  } catch {
    return [];
  }
  const out: YouTubeResult[] = [];
  for (const e of data.entries ?? []) {
    if (!e.id || !ID_RE.test(e.id)) continue;
    const thumbs = (e.thumbnails ?? []).filter((t) => t.url);
    // a mid-sized thumbnail is plenty for a card
    const thumb = thumbs.sort((a, b) => (a.width ?? 0) - (b.width ?? 0)).find((t) => (t.width ?? 0) >= 300) ?? thumbs[thumbs.length - 1];
    out.push({
      id: e.id,
      url: `https://www.youtube.com/watch?v=${e.id}`,
      title: e.title ?? "",
      channel: e.channel ?? e.uploader ?? "",
      duration: typeof e.duration === "number" ? Math.round(e.duration) : 0,
      ...(thumb?.url ? { thumbnail: thumb.url } : {}),
    });
  }
  return out;
}

const norm = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Whether the channel looks like the artist's own: contains the artist's name, VEVO, or is a "- Topic" channel. */
export function isOfficialChannel(channel: string, artist: string): boolean {
  const c = norm(channel);
  const a = norm(artist).replace(/^the /, "");
  if (/vevo/.test(c) || /- topic$/i.test(channel.trim())) return true;
  if (!a) return false;
  return c.replace(/ /g, "").includes(a.replace(/ /g, ""));
}

const BAD_TITLE = /\b(cover|live|karaoke|lesson|tutorial|reaction|instrumental|remix|slowed|sped up|8d|backing track|guitar)\b/i;

/**
 * Orders search results: official channel first, then a duration within ±25% of the expected length
 * (when known), then titles that name the song without "cover", "live", "karaoke" and the like.
 * Ties keep YouTube's order. Marks `official` on each result.
 */
export function rankResults(
  results: YouTubeResult[],
  opts: { artist?: string; title?: string; expectedSeconds?: number } = {},
): YouTubeResult[] {
  const t = norm(opts.title ?? "");
  const scored = results.map((r, i) => {
    const official = opts.artist ? isOfficialChannel(r.channel, opts.artist) : false;
    let score = 0;
    if (official) score += 4;
    if (opts.expectedSeconds && r.duration) {
      if (Math.abs(r.duration - opts.expectedSeconds) <= opts.expectedSeconds * 0.25) score += 2;
    }
    const title = norm(r.title);
    if (t && title.includes(t)) score += 1;
    if (BAD_TITLE.test(r.title) && !(t && BAD_TITLE.test(opts.title ?? ""))) score -= 3;
    if (r.duration > MAX_VIDEO_SECONDS) score -= 5;
    return { r: { ...r, official }, score, i };
  });
  return scored.sort((a, b) => b.score - a.score || a.i - b.i).map((s) => s.r);
}

/** The search text for a song: `<artist> <title> official audio`. */
export function songQuery(artist: string, title: string): string {
  return `${artist} ${title} official audio`.replace(/\s+/g, " ").trim();
}

/** Searches YouTube with yt-dlp (no download). Rejects with a SyncError written for people. */
export async function searchYouTube(query: string, limit = 3, signal?: AbortSignal): Promise<YouTubeResult[]> {
  const q = query.replace(/\s+/g, " ").trim().slice(0, 200);
  if (!q) return [];
  const n = Math.max(1, Math.min(10, Math.floor(limit)));
  const res = await runYtDlp(["--flat-playlist", "-J", "--no-warnings", `ytsearch${n}:${q}`], signal);
  if (res.code !== 0) {
    console.error(`[autosync] yt-dlp search exited ${res.code}:\n${res.stderr.slice(-2000)}`);
    const e = friendlyYtDlpError(res.stderr);
    throw e.message === YT_FAILED ? new SyncError(YT_SEARCH_FAILED, true) : e;
  }
  return parseSearchJson(res.stdout);
}
