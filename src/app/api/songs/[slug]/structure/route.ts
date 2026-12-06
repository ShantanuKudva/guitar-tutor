import { connection } from "next/server";
import { apiError, SONG_NOT_FOUND_MESSAGE, SONG_UNREADABLE_MESSAGE, withApiErrors } from "@/lib/api/errors";
import { listVersions } from "@/lib/rhythm/versions";
import { getSong, getSync } from "@/lib/song/store";
import { runningStructureJobFor } from "@/lib/structure/jobs";
import { NEEDS_SYNC, readStructurePending, startStructureFit } from "@/lib/structure/run";

type Ctx = { params: Promise<{ slug: string }> };

/** Starts "Fit structure to recording" → {id}. Needs an accepted sync. */
export const POST = withApiErrors("POST /api/songs/[slug]/structure", async (_request: Request, { params }: Ctx) => {
  await connection();
  const { slug } = await params;
  const entry = await getSong(slug);
  if (!entry) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
  if (!entry.song) return apiError(400, "song_unreadable", SONG_UNREADABLE_MESSAGE);
  const sync = await getSync(slug);
  if (!sync?.lines.length) return apiError(400, "needs_sync", NEEDS_SYNC);
  const job = startStructureFit(slug);
  return Response.json({ id: job.id });
});

/**
 * What the structure fit has for this song: {synced, running: {id} | null, pending: result | null,
 * versions: number of backups Undo can restore}.
 */
export const GET = withApiErrors("GET /api/songs/[slug]/structure", async (_request: Request, { params }: Ctx) => {
  await connection();
  const { slug } = await params;
  if (!(await getSong(slug))) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
  const job = runningStructureJobFor(slug);
  return Response.json({
    synced: !!(await getSync(slug))?.lines.length,
    running: job ? { id: job.id } : null,
    pending: await readStructurePending(slug),
    versions: (await listVersions(slug)).length,
  });
});
