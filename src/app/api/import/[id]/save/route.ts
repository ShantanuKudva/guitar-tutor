import fs from "node:fs/promises";
import path from "node:path";
import { connection } from "next/server";
import { apiError, withApiErrors } from "@/lib/api/errors";
import { validateSong } from "@/lib/song/schema";
import { getSong, importDir, moveImportToSong, saveSong, slugify } from "@/lib/song/store";
import { getJob, markSaved } from "@/lib/tutor/jobs";

async function uniqueSlug(base: string): Promise<string> {
  for (let n = 1; n < 1000; n++) {
    const slug = n === 1 ? base : `${base.slice(0, 120)}-${n}`;
    if (!(await getSong(slug))) return slug;
  }
  return `${base.slice(0, 100)}-${Date.now()}`;
}

/** Saves the reviewed song to the Library: {song} → {slug} | {error, code}. */
export const POST = withApiErrors("POST /api/import/[id]/save", async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
  await connection();
  const { id } = await params;
  let dir: string;
  try {
    dir = importDir(id);
  } catch {
    return apiError(404, "not_found", "That import has expired. Import the song again.");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(400, "invalid_input", "The song didn't come through. Try saving again.");
  }
  const r = validateSong((body as { song?: unknown } | null)?.song, { strict: true });
  if (!r.ok) {
    console.error(`[api] save ${id}: song failed validation:\n${r.errors.join("\n")}`);
    return apiError(
      400,
      "invalid_input",
      "Some details in this song aren't right, so it couldn't be saved. Import it again, or try a different version of the tab.",
    );
  }

  const job = getJob(id);
  let lesson = job?.draft?.lesson;
  if (lesson === undefined) lesson = await fs.readFile(path.join(dir, "lesson.md"), "utf8").catch(() => undefined);

  const slug = await uniqueSlug(slugify(r.song.meta.title, r.song.meta.artist));
  await saveSong(slug, r.song, lesson ? { lesson } : {});
  await fs.mkdir(dir, { recursive: true });
  await moveImportToSong(id, slug);
  markSaved(id);
  return Response.json({ slug });
});
