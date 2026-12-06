import { connection } from "next/server";
import { apiError, SONG_NOT_FOUND_MESSAGE, SONG_UNREADABLE_MESSAGE, withApiErrors } from "@/lib/api/errors";
import { songFingerprint } from "@/lib/rhythm/run";
import { backupSong } from "@/lib/rhythm/versions";
import { validateSong } from "@/lib/song/schema";
import { getSong, getSync, saveSong, saveSync } from "@/lib/song/store";
import { getStructureJob } from "@/lib/structure/jobs";
import { clearStructurePending, readRecordAnalysis, readStructurePending, RESYNC_HINT, resyncFor } from "@/lib/structure/run";

type Ctx = { params: Promise<{ slug: string; id: string }> };

/**
 * Accepts a structure fit: backs up song.json and sync.json to versions/, saves the new song, then re-derives
 * sync.json from the record's cached words (no download). Without cached words the old sync stays, since
 * every line keeps its place in the lyric sheet. → {saved: true, backup, resynced, note?}.
 */
export const POST = withApiErrors("POST /api/songs/[slug]/structure/[id]/accept", async (_request: Request, { params }: Ctx) => {
  await connection();
  const { slug, id } = await params;
  const entry = await getSong(slug);
  if (!entry) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
  if (!entry.song) return apiError(400, "song_unreadable", SONG_UNREADABLE_MESSAGE);

  const job = getStructureJob(id);
  const result = job?.slug === slug && job.result ? job.result : await readStructurePending(slug);
  if (!result || result.id !== id) return apiError(404, "not_found", "That structure fit couldn't be found. Run it again.");
  if (result.base !== songFingerprint(entry.song)) {
    return apiError(409, "invalid_input", "The song changed since this was worked out. Fit the structure again.");
  }
  const checked = validateSong(result.song);
  if (!checked.ok) {
    console.warn(`[api] structure ${slug}: fitted song doesn't validate`, checked.errors);
    return apiError(409, "invalid_input", "This fit couldn't be saved. Fit the structure again.");
  }
  const sync = await getSync(slug);
  const backup = await backupSong(slug, entry.song, new Date(), sync);
  await saveSong(slug, checked.song);
  const next = resyncFor(checked.song, (await readRecordAnalysis(slug)).words);
  if (next) await saveSync(slug, next);
  await clearStructurePending(slug, id);
  return Response.json({ saved: true, backup, resynced: !!next, ...(next ? {} : { note: RESYNC_HINT }) });
});
