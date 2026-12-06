import { connection } from "next/server";
import { apiError, SONG_NOT_FOUND_MESSAGE, withApiErrors } from "@/lib/api/errors";
import { getSong } from "@/lib/song/store";
import { deleteStructureJob, getStructureJob } from "@/lib/structure/jobs";
import { clearStructurePending } from "@/lib/structure/run";

type Ctx = { params: Promise<{ slug: string; id: string }> };

/** Discards a structure fit: stops it if running and forgets its result. */
export const DELETE = withApiErrors("DELETE /api/songs/[slug]/structure/[id]", async (_request: Request, { params }: Ctx) => {
  await connection();
  const { slug, id } = await params;
  if (!(await getSong(slug))) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
  const job = getStructureJob(id);
  const known = !!job && job.slug === slug;
  if (known) deleteStructureJob(id);
  const cleared = await clearStructurePending(slug, id);
  if (!known && !cleared) return apiError(404, "not_found", "That structure fit couldn't be found. It may already be gone.");
  return new Response(null, { status: 204 });
});
