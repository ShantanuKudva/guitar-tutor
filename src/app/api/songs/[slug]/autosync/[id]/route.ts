import { connection } from "next/server";
import { apiError, SONG_NOT_FOUND_MESSAGE, withApiErrors } from "@/lib/api/errors";
import { getSong } from "@/lib/song/store";
import { deleteAutoSyncJob, getAutoSyncJob } from "@/lib/sync/jobs";
import { clearPending, removeVideoAudio } from "@/lib/sync/run";
import { parseYouTubeUrl } from "@/lib/sync/youtube";

type Ctx = { params: Promise<{ slug: string; id: string }> };

/**
 * Discards an Auto-sync run: stops it if running, forgets the result and deletes its downloaded audio
 * (kept when it is the recording of the accepted sync, whose vocals the player uses).
 */
export const DELETE = withApiErrors("DELETE /api/songs/[slug]/autosync/[id]", async (_request: Request, { params }: Ctx) => {
  await connection();
  const { slug, id } = await params;
  if (!(await getSong(slug))) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
  const job = getAutoSyncJob(id);
  const known = !!job && job.slug === slug;
  if (known) deleteAutoSyncJob(id);
  const cleared = await clearPending(slug, { id, removeAudio: true });
  const videoId = known ? parseYouTubeUrl(job.url)?.id : undefined;
  if (videoId && !cleared) await removeVideoAudio(slug, videoId);
  if (!known && !cleared) return apiError(404, "not_found", "That Auto-sync run couldn't be found. It may already be gone.");
  return new Response(null, { status: 204 });
});
