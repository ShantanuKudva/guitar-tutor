import { connection } from "next/server";
import { apiError, SONG_NOT_FOUND_MESSAGE, withApiErrors } from "@/lib/api/errors";
import { getSong } from "@/lib/song/store";
import { vocalsStatus } from "@/lib/sync/run";

type Ctx = { params: Promise<{ slug: string }> };

/**
 * The accepted recording's audio for the player: → {vocals: boolean, duration: number | null}.
 * `vocals` says whether GET /api/songs/[slug]/audio/vocals has a file; `duration` is the record's length.
 */
export const GET = withApiErrors("GET /api/songs/[slug]/audio", async (_request: Request, { params }: Ctx) => {
  await connection();
  const { slug } = await params;
  if (!(await getSong(slug))) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
  return Response.json(await vocalsStatus(slug));
});
