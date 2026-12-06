// Server-only: backups of song.json, written before "Fix rhythm from recording" or "Fit structure to
// recording" saves a new one.
//   data/songs/<slug>/versions/<ISO time, ":" and "." as "-">.json
//   data/songs/<slug>/versions/<same name>.sync.json   sync.json as it was, when the save also changed it
import fs from "node:fs/promises";
import path from "node:path";
import { dataRoot, isValidSlug, saveSong, saveSync } from "@/lib/song/store";
import { SongSyncSchema, type SongSync } from "@/lib/music/sync";
import { SongSchema, type Song } from "@/lib/song/schema";

export type SongVersion = { name: string; createdAt: string };

const NAME_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z(?:-\d+)?\.json$/;

export function versionsDir(slug: string): string {
  if (!isValidSlug(slug)) throw new Error(`invalid slug "${slug}"`);
  return path.join(dataRoot(), "songs", slug, "versions");
}

/** "2026-12-05T10:00:00.000Z" → "2026-12-05T10-00-00-000Z.json" */
export const versionName = (iso: string) => `${iso.replace(/[:.]/g, "-")}.json`;

function createdAtOf(name: string): string | null {
  const m = name.match(NAME_RE);
  return m ? `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z` : null;
}

/** Backups, newest first. */
export async function listVersions(slug: string): Promise<SongVersion[]> {
  let names: string[];
  try {
    names = await fs.readdir(versionsDir(slug));
  } catch {
    return [];
  }
  return names
    .map((name) => ({ name, createdAt: createdAtOf(name) }))
    .filter((v): v is SongVersion => v.createdAt !== null)
    .sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
}

const syncSidecar = (name: string) => name.replace(/\.json$/, ".sync.json");

/** Writes a copy of `song` (and of `sync`, when given) to versions/. Returns the song backup's file name. */
export async function backupSong(slug: string, song: Song, now = new Date(), sync?: SongSync | null): Promise<string> {
  const dir = versionsDir(slug);
  await fs.mkdir(dir, { recursive: true });
  let name = versionName(now.toISOString());
  for (let i = 1; await fs.access(path.join(dir, name)).then(() => true, () => false); i++) name = versionName(now.toISOString()).replace(/\.json$/, `-${i}.json`);
  if (sync) await fs.writeFile(path.join(dir, syncSidecar(name)), JSON.stringify(sync, null, 2) + "\n");
  await fs.writeFile(path.join(dir, name), JSON.stringify(song, null, 2) + "\n");
  return name;
}

/**
 * Puts the newest backup back as song.json (and its sync.json, when one was backed up with it) and removes
 * that backup, so a second undo goes one further back. Returns the restored version, or null when there is none (or it no longer reads as a song).
 */
export async function restoreLatest(slug: string): Promise<{ version: SongVersion; song: Song } | null> {
  for (const version of await listVersions(slug)) {
    const file = path.join(versionsDir(slug), version.name);
    let song: Song;
    try {
      const r = SongSchema.safeParse(JSON.parse(await fs.readFile(file, "utf8")));
      if (!r.success) {
        console.warn(`[rhythm] ${slug}/versions/${version.name} isn't a valid song, skipping it`);
        continue;
      }
      song = r.data;
    } catch {
      continue;
    }
    await saveSong(slug, song);
    const sidecar = path.join(versionsDir(slug), syncSidecar(version.name));
    try {
      const r = SongSyncSchema.safeParse(JSON.parse(await fs.readFile(sidecar, "utf8")));
      if (r.success) await saveSync(slug, r.data);
    } catch {
      // no sync was backed up with this version
    }
    await fs.rm(sidecar, { force: true });
    await fs.rm(file, { force: true });
    return { version, song };
  }
  return null;
}
