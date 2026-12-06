import { connection } from "next/server";
import {
  apiError,
  SONG_EXISTS_MESSAGE,
  TRASH_NOT_FOUND_MESSAGE,
  withApiErrors,
} from "@/lib/api/errors";
import { restoreSong, SongExistsError } from "@/lib/song/store";

/** Puts a deleted song back in the library: → {slug} | {error, code}. 409 conflict if the slug is taken again. */
export const POST = withApiErrors(
  "POST /api/songs/trash/[id]/restore",
  async (
    _request: Request,
    { params }: { params: Promise<{ id: string }> },
  ) => {
    await connection();
    const { id } = await params;
    let slug: string | null;
    try {
      slug = await restoreSong(id);
    } catch (e) {
      if (e instanceof SongExistsError)
        return apiError(409, "conflict", SONG_EXISTS_MESSAGE);
      throw e;
    }
    if (!slug) return apiError(404, "not_found", TRASH_NOT_FOUND_MESSAGE);
    return Response.json({ slug });
  },
);
