import { connection } from "next/server";
import {
  apiError,
  claudeFailureResponse,
  SONG_NOT_FOUND_MESSAGE,
  SONG_UNREADABLE_MESSAGE,
  withApiErrors,
} from "@/lib/api/errors";
import { getSong, saveLesson } from "@/lib/song/store";
import { writeLesson } from "@/lib/tutor/lesson";

/** Regenerates lesson.md for a song: → {lesson} | {error, code}. */
export const POST = withApiErrors(
  "POST /api/songs/[slug]/lesson",
  async (request: Request, { params }: { params: Promise<{ slug: string }> }) => {
    await connection();
    const { slug } = await params;
    const entry = await getSong(slug);
    if (!entry) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
    if (!entry.song) {
      console.error(`[api] lesson ${slug}: song is unreadable:\n${entry.error}`);
      return apiError(400, "song_unreadable", SONG_UNREADABLE_MESSAGE);
    }
    let lesson: string;
    try {
      lesson = await writeLesson(entry.song, request.signal);
    } catch (e) {
      const raw = (e as Error)?.message ?? String(e);
      console.error(`[api] lesson ${slug}: Claude failed:`, raw);
      return claudeFailureResponse(raw, "Claude couldn't write the lesson right now. Try again in a moment.");
    }
    await saveLesson(slug, lesson);
    return Response.json({ lesson });
  },
);
