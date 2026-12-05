import { connection } from "next/server";
import { apiError, withApiErrors } from "@/lib/api/errors";
import { rankResults, searchYouTube, songQuery, SyncError } from "@/lib/sync/youtube";

const MAX_RESULTS = 3;

/**
 * Suggests recordings to sync with: GET ?artist=&title=[&q=][&seconds=] → {results}. With artist and
 * title it searches "<artist> <title> official audio" and ranks the artist's own uploads first.
 * `seconds` (the song's expected length) ranks uploads of about that length higher.
 */
export const GET = withApiErrors("GET /api/youtube/search", async (request: Request) => {
  await connection();
  const sp = new URL(request.url).searchParams;
  const artist = (sp.get("artist") ?? "").trim().slice(0, 120);
  const title = (sp.get("title") ?? "").trim().slice(0, 160);
  const q = (sp.get("q") ?? "").trim().slice(0, 200) || (title ? songQuery(artist, title) : "");
  if (!q) return apiError(400, "invalid_input", "Add a song title to search for.");
  const seconds = Number(sp.get("seconds"));
  try {
    // ask for a few more than we show, so ranking has something to choose from
    const found = await searchYouTube(q, MAX_RESULTS + 3, request.signal);
    const results = rankResults(found, { artist, title, expectedSeconds: seconds > 0 ? seconds : undefined }).slice(0, MAX_RESULTS);
    return Response.json({ results });
  } catch (e) {
    // 424, not 5xx: the client shows a 4xx body as written, and these sentences are for people
    if (e instanceof SyncError) return apiError(424, "upstream_failed", e.message);
    throw e;
  }
});
