// Server-only: file-based song store. Import only from route handlers and server components.
// (Not using the `server-only` package because it isn't installed and would break Vitest.)
import fs from "node:fs/promises";
import path from "node:path";
import { SongSyncSchema, type SongSync } from "@/lib/music/sync";
import { SongSchema, formatSongErrors, type Song } from "./schema";

/*
 * Layout under the data root (GT_DATA_DIR, default ./data):
 *   songs/<slug>/song.json, lesson.md, chat.json, sync.json, source/
 *   imports/<id>/            an import in progress (its input files)
 *   imports/failed/<id>/     a failed import, plus error.txt
 *   .seeded                  marker written by ensureSeeded()
 */

/**
 * One song folder. A valid song.json gives `song`; an invalid one gives `error` (technical,
 * for the server log only) plus whatever `hint` could still be read from its meta.
 */
export type SongEntry = { slug: string; song?: Song; error?: string; hint?: SongHint };
/** Best-effort meta from a song.json that failed validation. */
export type SongHint = { title?: string; artist?: string; source?: string };

function readHint(json: unknown): SongHint | undefined {
  const meta = (json as { meta?: Record<string, unknown> } | null)?.meta;
  if (!meta || typeof meta !== "object") return undefined;
  const pick = (k: string) => (typeof meta[k] === "string" && (meta[k] as string).trim() ? (meta[k] as string).trim() : undefined);
  const hint: SongHint = { title: pick("title"), artist: pick("artist"), source: pick("source") };
  return hint.title || hint.artist || hint.source ? hint : undefined;
}
export type Chat = { sessionId?: string; messages: unknown[] };
export type SourceFile = { name: string; data: string | Buffer };
export type SaveExtras = { lesson?: string; source?: SourceFile[] };

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,127}$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export const dataRoot = () => process.env.GT_DATA_DIR ?? path.join(/* turbopackIgnore: true */ process.cwd(), "data");
export const seedRoot = () => path.join(/* turbopackIgnore: true */ process.cwd(), "seed", "songs");
const songsDir = () => path.join(dataRoot(), "songs");

export const isValidSlug = (slug: string) => SLUG_RE.test(slug);

function songDir(slug: string): string {
  if (!isValidSlug(slug)) throw new Error(`invalid slug "${slug}": use lowercase letters, digits and dashes`);
  return path.join(songsDir(), slug);
}

/** "Here Comes Café", "The Band" → "here-comes-cafe-the-band". Falls back to "song". */
export function slugify(title: string, artist: string): string {
  const s = `${title} ${artist}`
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");
  return s || "song";
}

const exists = (p: string) =>
  fs.access(p).then(
    () => true,
    () => false,
  );

async function readText(p: string): Promise<string | null> {
  try {
    return await fs.readFile(p, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

async function writeAtomic(p: string, data: string | Buffer): Promise<void> {
  await fs.mkdir(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, p);
}

async function readEntry(slug: string): Promise<SongEntry | null> {
  const text = await readText(path.join(songsDir(), slug, "song.json"));
  if (text === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    return { slug, error: `song.json is not valid JSON: ${(e as Error).message}` };
  }
  const r = SongSchema.safeParse(json);
  if (r.success) return { slug, song: r.data };
  const hint = readHint(json);
  return { slug, error: formatSongErrors(r.error).join("\n"), ...(hint ? { hint } : {}) };
}

/** Every folder under songs/ that has a song.json, sorted by slug. Invalid files come back as {slug, error}. */
export async function listSongs(): Promise<SongEntry[]> {
  let names: string[];
  try {
    names = (await fs.readdir(songsDir(), { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  const entries = await Promise.all(names.filter(isValidSlug).sort().map(readEntry));
  return entries.filter((e): e is SongEntry => e !== null);
}

/** null when there is no such song (or the slug is malformed); {slug, error} when song.json is invalid. */
export async function getSong(slug: string): Promise<SongEntry | null> {
  if (!isValidSlug(slug)) return null;
  return readEntry(slug);
}

/** Validates, then writes song.json (and lesson.md / source files when given). Throws with formatted errors if invalid. */
export async function saveSong(slug: string, song: Song, extras: SaveExtras = {}): Promise<void> {
  const dir = songDir(slug);
  const r = SongSchema.safeParse(song);
  if (!r.success) throw new Error(`song is invalid:\n${formatSongErrors(r.error).join("\n")}`);
  await writeAtomic(path.join(dir, "song.json"), JSON.stringify(r.data, null, 2) + "\n");
  if (extras.lesson !== undefined) await writeAtomic(path.join(dir, "lesson.md"), extras.lesson);
  for (const f of extras.source ?? []) {
    const name = path.basename(f.name);
    if (!name || name === "." || name === "..") throw new Error(`invalid source file name "${f.name}"`);
    await writeAtomic(path.join(dir, "source", name), f.data);
  }
}

export async function getLesson(slug: string): Promise<string | null> {
  if (!isValidSlug(slug)) return null;
  return readText(path.join(songDir(slug), "lesson.md"));
}

export async function saveLesson(slug: string, md: string): Promise<void> {
  await writeAtomic(path.join(songDir(slug), "lesson.md"), md);
}

/** Chat history; `{messages: []}` when there is none yet or the file is unreadable. */
export async function getChat(slug: string): Promise<Chat> {
  if (!isValidSlug(slug)) return { messages: [] };
  const text = await readText(path.join(songDir(slug), "chat.json"));
  if (text === null) return { messages: [] };
  try {
    const j = JSON.parse(text) as Partial<Chat>;
    const chat: Chat = { messages: Array.isArray(j.messages) ? j.messages : [] };
    if (typeof j.sessionId === "string") chat.sessionId = j.sessionId;
    return chat;
  } catch {
    return { messages: [] };
  }
}

export async function saveChat(slug: string, chat: Chat): Promise<void> {
  await writeAtomic(path.join(songDir(slug), "chat.json"), JSON.stringify(chat, null, 2) + "\n");
}

/**
 * Line start times recorded against the real recording (sync.json), or null when there is none.
 * A file that isn't valid JSON or doesn't match SongSyncSchema counts as none (with a warning).
 */
export async function getSync(slug: string): Promise<SongSync | null> {
  if (!isValidSlug(slug)) return null;
  const text = await readText(path.join(songDir(slug), "sync.json"));
  if (text === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    console.warn(`[store] ${slug}/sync.json is not valid JSON, ignoring it: ${(e as Error).message}`);
    return null;
  }
  const r = SongSyncSchema.safeParse(json);
  if (!r.success) {
    console.warn(`[store] ${slug}/sync.json doesn't match the sync format, ignoring it: ${r.error.message}`);
    return null;
  }
  return r.data;
}

/** Validates, then writes sync.json. Throws if the sync is invalid. */
export async function saveSync(slug: string, sync: SongSync): Promise<void> {
  const dir = songDir(slug);
  const data = SongSyncSchema.parse(sync);
  await writeAtomic(path.join(dir, "sync.json"), JSON.stringify(data, null, 2) + "\n");
}

/** Removes sync.json. No error when there isn't one. */
export async function clearSync(slug: string): Promise<void> {
  await fs.rm(path.join(songDir(slug), "sync.json"), { force: true });
}

/**
 * First run only: copy every folder under seed/songs into data/songs (skipping any that already
 * exist), then write a `.seeded` marker so a deleted seed song doesn't come back.
 */
export async function ensureSeeded(seedDir: string = seedRoot()): Promise<void> {
  const marker = path.join(dataRoot(), ".seeded");
  if (await exists(marker)) return;
  let names: string[] = [];
  try {
    names = (await fs.readdir(seedDir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  await fs.mkdir(songsDir(), { recursive: true });
  for (const name of names) {
    const dest = path.join(songsDir(), name);
    if (!(await exists(dest))) await fs.cp(path.join(seedDir, name), dest, { recursive: true });
  }
  await fs.writeFile(marker, new Date().toISOString() + "\n");
}

function checkId(id: string): string {
  if (!ID_RE.test(id) || id === "failed") throw new Error(`invalid import id "${id}"`);
  return id;
}

/** Folder for an import in progress (not created here). */
export function importDir(id: string): string {
  return path.join(dataRoot(), "imports", checkId(id));
}

/** Folder a failed import is kept in. */
export function failedImportDir(id: string): string {
  return path.join(dataRoot(), "imports", "failed", checkId(id));
}

/** Move imports/<id> to imports/failed/<id> (replacing an older failure) and write error.txt there. */
export async function moveImportToFailed(id: string, error: string): Promise<string> {
  const from = importDir(id);
  const to = failedImportDir(id);
  await fs.mkdir(path.dirname(to), { recursive: true });
  await fs.rm(to, { recursive: true, force: true });
  if (await exists(from)) await fs.rename(from, to);
  else await fs.mkdir(to, { recursive: true });
  await fs.writeFile(path.join(to, "error.txt"), error);
  return to;
}

/** Move imports/<id> to songs/<slug>/source, replacing any previous source folder. */
export async function moveImportToSong(id: string, slug: string): Promise<string> {
  const from = importDir(id);
  const to = path.join(songDir(slug), "source");
  await fs.mkdir(path.dirname(to), { recursive: true });
  await fs.rm(to, { recursive: true, force: true });
  await fs.rename(from, to);
  return to;
}
