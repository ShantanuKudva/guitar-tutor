import { connection } from "next/server";
import {
  apiError,
  SONG_NOT_FOUND_MESSAGE,
  withApiErrors,
} from "@/lib/api/errors";
import { deleteSong } from "@/lib/song/store";

/** Moves a song to the trash: → {trashId} | {error, code}. Restore with POST /api/songs/trash/[id]/restore. */
export const DELETE = withApiErrors(
  "DELETE /api/songs/[slug]",
  async (
    _request: Request,
    { params }: { params: Promise<{ slug: string }> },
  ) => {
    await connection();
    const { slug } = await params;
    const trashId = await deleteSong(slug);
    if (!trashId) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
    return Response.json({ trashId });
  },
);
