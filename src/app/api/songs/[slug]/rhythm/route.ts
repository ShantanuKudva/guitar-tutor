import { connection } from "next/server";
import { apiError, SONG_NOT_FOUND_MESSAGE, SONG_UNREADABLE_MESSAGE, withApiErrors } from "@/lib/api/errors";
import { runningRhythmJobFor } from "@/lib/rhythm/jobs";
import { NEEDS_AUDIO, NEEDS_SYNC, readRhythmPending, rhythmBlocker, startRhythmFix } from "@/lib/rhythm/run";
import { listVersions } from "@/lib/rhythm/versions";
import { getSong, getSync } from "@/lib/song/store";

type Ctx = { params: Promise<{ slug: string }> };

/** Starts "Fix rhythm from recording" → {id}. Needs an accepted sync and its downloaded record. */
export const POST = withApiErrors("POST /api/songs/[slug]/rhythm", async (_request: Request, { params }: Ctx) => {
  await connection();
  const { slug } = await params;
  const entry = await getSong(slug);
  if (!entry) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
  if (!entry.song) return apiError(400, "song_unreadable", SONG_UNREADABLE_MESSAGE);
  const blocker = await rhythmBlocker(slug);
  if (blocker) return apiError(400, "needs_sync", blocker === "needs_sync" ? NEEDS_SYNC : NEEDS_AUDIO);
  const job = startRhythmFix(slug);
  return Response.json({ id: job.id });
});

/**
 * What the rhythm fix has for this song: {synced, running: {id} | null, pending: result | null,
 * versions: number of backups Undo can restore}.
 */
export const GET = withApiErrors("GET /api/songs/[slug]/rhythm", async (_request: Request, { params }: Ctx) => {
  await connection();
  const { slug } = await params;
  if (!(await getSong(slug))) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
  const job = runningRhythmJobFor(slug);
  return Response.json({
    synced: !!(await getSync(slug)),
    running: job ? { id: job.id } : null,
    pending: await readRhythmPending(slug),
    versions: (await listVersions(slug)).length,
  });
});
