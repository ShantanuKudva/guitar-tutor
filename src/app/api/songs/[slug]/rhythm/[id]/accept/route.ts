import { connection } from "next/server";
import { apiError, SONG_NOT_FOUND_MESSAGE, SONG_UNREADABLE_MESSAGE, withApiErrors } from "@/lib/api/errors";
import { getRhythmJob } from "@/lib/rhythm/jobs";
import { clearRhythmPending, readRhythmPending, songFingerprint } from "@/lib/rhythm/run";
import { backupSong } from "@/lib/rhythm/versions";
import { validateSong } from "@/lib/song/schema";
import { getSong, saveSong } from "@/lib/song/store";

type Ctx = { params: Promise<{ slug: string; id: string }> };

/**
 * Accepts a rhythm fix: backs up the current song.json to versions/<time>.json, then saves the fitted song
 * through the store. → {saved: true, backup: <file name>}.
 */
export const POST = withApiErrors("POST /api/songs/[slug]/rhythm/[id]/accept", async (_request: Request, { params }: Ctx) => {
  await connection();
  const { slug, id } = await params;
  const entry = await getSong(slug);
  if (!entry) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
  if (!entry.song) return apiError(400, "song_unreadable", SONG_UNREADABLE_MESSAGE);

  const job = getRhythmJob(id);
  const result = job?.slug === slug && job.result ? job.result : await readRhythmPending(slug);
  if (!result || result.id !== id) return apiError(404, "not_found", "That rhythm fix couldn't be found. Run it again.");
  if (result.base !== songFingerprint(entry.song)) {
    return apiError(409, "invalid_input", "The song changed since this was worked out. Run the rhythm fix again.");
  }
  const checked = validateSong(result.song);
  if (!checked.ok) {
    console.warn(`[api] rhythm ${slug}: fitted song doesn't validate`, checked.errors);
    return apiError(409, "invalid_input", "This fix couldn't be saved. Run the rhythm fix again.");
  }
  const backup = await backupSong(slug, entry.song);
  await saveSong(slug, checked.song);
  await clearRhythmPending(slug, id);
  return Response.json({ saved: true, backup });
});
