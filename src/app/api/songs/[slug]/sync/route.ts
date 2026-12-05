import { connection } from "next/server";
import { apiError, SONG_NOT_FOUND_MESSAGE, SONG_UNREADABLE_MESSAGE, withApiErrors } from "@/lib/api/errors";
import { SongSyncSchema, syncProblems } from "@/lib/music/sync";
import { clearSync, getSong, getSync, saveSync } from "@/lib/song/store";

type Ctx = { params: Promise<{ slug: string }> };

const INVALID_SYNC_MESSAGE = "That sync couldn't be saved. Sync the song again.";

/** The song's line start times against the recording: → {sync: SongSync | null} | {error, code}. */
export const GET = withApiErrors("GET /api/songs/[slug]/sync", async (_request: Request, { params }: Ctx) => {
  await connection();
  const { slug } = await params;
  if (!(await getSong(slug))) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
  return Response.json({ sync: await getSync(slug) });
});

/** Saves sync.json. Body: a SongSync. → {sync} | {error, code}. */
export const PUT = withApiErrors("PUT /api/songs/[slug]/sync", async (request: Request, { params }: Ctx) => {
  await connection();
  const { slug } = await params;
  const entry = await getSong(slug);
  if (!entry) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
  if (!entry.song) {
    console.error(`[api] sync ${slug}: song is unreadable:\n${entry.error}`);
    return apiError(400, "song_unreadable", SONG_UNREADABLE_MESSAGE);
  }
  const body: unknown = await request.json().catch(() => null);
  const parsed = SongSyncSchema.safeParse(body);
  if (!parsed.success) {
    console.warn(`[api] sync ${slug}: invalid body: ${parsed.error.message}`);
    return apiError(400, "invalid_input", INVALID_SYNC_MESSAGE);
  }
  const problems = syncProblems(entry.song, parsed.data);
  if (problems.length) {
    console.warn(`[api] sync ${slug}: lines don't match the song:\n${problems.join("\n")}`);
    return apiError(400, "invalid_input", INVALID_SYNC_MESSAGE);
  }
  await saveSync(slug, parsed.data);
  return Response.json({ sync: parsed.data });
});

/** Removes sync.json. → 204 | {error, code}. */
export const DELETE = withApiErrors("DELETE /api/songs/[slug]/sync", async (_request: Request, { params }: Ctx) => {
  await connection();
  const { slug } = await params;
  if (!(await getSong(slug))) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
  await clearSync(slug);
  return new Response(null, { status: 204 });
});
