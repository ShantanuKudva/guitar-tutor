import { connection } from "next/server";
import { apiError, SONG_NOT_FOUND_MESSAGE, SONG_UNREADABLE_MESSAGE, withApiErrors } from "@/lib/api/errors";
import { getSong } from "@/lib/song/store";
import { runningJobFor } from "@/lib/sync/jobs";
import { readPending, startAutoSync } from "@/lib/sync/run";
import { parseYouTubeUrl } from "@/lib/sync/youtube";

type Ctx = { params: Promise<{ slug: string }> };

const NOT_YOUTUBE_MESSAGE = "That isn't a YouTube link. Paste a youtube.com or youtu.be address.";

/** Starts Auto-sync from a YouTube link: {url} → {id}. */
export const POST = withApiErrors("POST /api/songs/[slug]/autosync", async (request: Request, { params }: Ctx) => {
  await connection();
  const { slug } = await params;
  const entry = await getSong(slug);
  if (!entry) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
  if (!entry.song) return apiError(400, "song_unreadable", SONG_UNREADABLE_MESSAGE);
  const body = (await request.json().catch(() => null)) as { url?: unknown } | null;
  const url = typeof body?.url === "string" ? body.url : "";
  if (!url.trim()) return apiError(400, "invalid_input", "Paste a YouTube link to the song first.");
  const link = parseYouTubeUrl(url);
  if (!link) return apiError(400, "invalid_input", NOT_YOUTUBE_MESSAGE);
  const job = startAutoSync(slug, link.url);
  return Response.json({ id: job.id });
});

/**
 * What Auto-sync has for this song: a running job ({running: {id, url}}) and/or a result waiting for
 * review ({pending: {id, url, title, report, sync}}). Both null when there is nothing.
 */
export const GET = withApiErrors("GET /api/songs/[slug]/autosync", async (_request: Request, { params }: Ctx) => {
  await connection();
  const { slug } = await params;
  if (!(await getSong(slug))) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
  const job = runningJobFor(slug);
  return Response.json({
    running: job ? { id: job.id, url: job.url } : null,
    pending: await readPending(slug),
  });
});
