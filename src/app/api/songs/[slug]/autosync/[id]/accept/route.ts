import { connection } from "next/server";
import { apiError, SONG_NOT_FOUND_MESSAGE, SONG_UNREADABLE_MESSAGE, withApiErrors } from "@/lib/api/errors";
import { SongSyncSchema, syncProblems } from "@/lib/music/sync";
import { getSong, saveSync } from "@/lib/song/store";
import { suggestedBpm } from "@/lib/sync/align";
import { getAutoSyncJob } from "@/lib/sync/jobs";
import { adoptVocals, clearPending, readPending } from "@/lib/sync/run";

type Ctx = { params: Promise<{ slug: string; id: string }> };

/**
 * Accepts an Auto-sync result: writes sync.json (through the store, same checks as PUT /sync) and
 * forgets the review. The recording's vocals (when separated) become audio/vocals.m4a, served by
 * GET /api/songs/[slug]/audio/vocals. Body {useRecordTempo?: boolean} → {sync, vocals, bpm?}. With useRecordTempo the record's
 * tempo comes back as `bpm` for the player; song.json is never changed here.
 */
export const POST = withApiErrors("POST /api/songs/[slug]/autosync/[id]/accept", async (request: Request, { params }: Ctx) => {
  await connection();
  const { slug, id } = await params;
  const entry = await getSong(slug);
  if (!entry) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
  if (!entry.song) return apiError(400, "song_unreadable", SONG_UNREADABLE_MESSAGE);
  const body = (await request.json().catch(() => null)) as { useRecordTempo?: unknown } | null;

  const job = getAutoSyncJob(id);
  const result = job?.slug === slug && job.result ? job.result : await readPending(slug);
  if (!result || result.id !== id) {
    return apiError(404, "not_found", "That Auto-sync result couldn't be found. Analyse the link again.");
  }
  const parsed = SongSyncSchema.safeParse(result.sync);
  if (!parsed.success || syncProblems(entry.song, parsed.data).length) {
    console.warn(`[api] autosync ${slug}: result no longer fits the song`, parsed.success ? syncProblems(entry.song, parsed.data) : parsed.error.message);
    return apiError(409, "invalid_input", "The song changed since this was analysed. Analyse the link again.");
  }
  await saveSync(slug, parsed.data);
  const vocals = await adoptVocals(result);
  await clearPending(slug, { id });
  return Response.json({
    sync: parsed.data,
    vocals,
    ...(body?.useRecordTempo === true ? { bpm: suggestedBpm(result.report) } : {}),
  });
});
