import { connection } from "next/server";
import { apiError, SONG_NOT_FOUND_MESSAGE, withApiErrors } from "@/lib/api/errors";
import { listVersions, restoreLatest } from "@/lib/rhythm/versions";
import { getSong } from "@/lib/song/store";

type Ctx = { params: Promise<{ slug: string }> };

/** Backups of song.json, newest first: {versions: [{name, createdAt}]}. */
export const GET = withApiErrors("GET /api/songs/[slug]/versions", async (_request: Request, { params }: Ctx) => {
  await connection();
  const { slug } = await params;
  if (!(await getSong(slug))) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
  return Response.json({ versions: await listVersions(slug) });
});

/** Undo: puts the newest backup back as song.json and removes it → {restored: {name, createdAt}}. */
export const POST = withApiErrors("POST /api/songs/[slug]/versions", async (_request: Request, { params }: Ctx) => {
  await connection();
  const { slug } = await params;
  if (!(await getSong(slug))) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
  const r = await restoreLatest(slug);
  if (!r) return apiError(404, "not_found", "There's no earlier version of this song to go back to.");
  return Response.json({ restored: r.version });
});
