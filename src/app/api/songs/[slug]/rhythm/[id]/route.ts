import { connection } from "next/server";
import { apiError, SONG_NOT_FOUND_MESSAGE, withApiErrors } from "@/lib/api/errors";
import { deleteRhythmJob, getRhythmJob } from "@/lib/rhythm/jobs";
import { clearRhythmPending } from "@/lib/rhythm/run";
import { getSong } from "@/lib/song/store";

type Ctx = { params: Promise<{ slug: string; id: string }> };

/** Discards a rhythm fix: stops it if running and forgets its result. The guitar stem stays cached. */
export const DELETE = withApiErrors("DELETE /api/songs/[slug]/rhythm/[id]", async (_request: Request, { params }: Ctx) => {
  await connection();
  const { slug, id } = await params;
  if (!(await getSong(slug))) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
  const job = getRhythmJob(id);
  const known = !!job && job.slug === slug;
  if (known) deleteRhythmJob(id);
  const cleared = await clearRhythmPending(slug, id);
  if (!known && !cleared) return apiError(404, "not_found", "That rhythm fix couldn't be found. It may already be gone.");
  return new Response(null, { status: 204 });
});
