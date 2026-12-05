import { connection } from "next/server";
import {
  apiError,
  classifyFailure,
  RATE_LIMIT_MESSAGE,
  SONG_NOT_FOUND_MESSAGE,
  SONG_UNREADABLE_MESSAGE,
  TUTOR_UNAVAILABLE_MESSAGE,
  withApiErrors,
} from "@/lib/api/errors";
import { getSong } from "@/lib/song/store";
import { AUTH_MESSAGE } from "@/lib/tutor/agent";
import { sseResponse } from "@/lib/tutor/sse";
import { askTutor, getTutorHistory } from "@/lib/tutor/tutor";

const MAX_MESSAGE = 4000;

type Ctx = { params: Promise<{ slug: string }> };

/** A failed tutor call, in words for the chat. The raw cause goes to the server log. */
function tutorErrorMessage(raw: string): string {
  switch (classifyFailure(raw)) {
    case "auth":
      return AUTH_MESSAGE;
    case "rate_limited":
      return RATE_LIMIT_MESSAGE;
    default:
      return TUTOR_UNAVAILABLE_MESSAGE;
  }
}

/** Chat history for the tutor sheet: → {messages}. */
export const GET = withApiErrors("GET /api/songs/[slug]/tutor", async (_request: Request, { params }: Ctx) => {
  await connection();
  const { slug } = await params;
  const entry = await getSong(slug);
  if (!entry) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
  return Response.json({ messages: await getTutorHistory(slug) });
});

/** Asks the tutor: {message} → text/event-stream of {type:"text"|"ui"|"error"} parts, then {type:"done"}. */
export const POST = withApiErrors("POST /api/songs/[slug]/tutor", async (request: Request, { params }: Ctx) => {
  await connection();
  const { slug } = await params;
  let message = "";
  try {
    const body = (await request.json()) as { message?: unknown };
    if (typeof body?.message === "string") message = body.message;
  } catch {
    // handled below
  }
  if (!message.trim()) return apiError(400, "invalid_input", "Type a question for the tutor.");
  if (message.length > MAX_MESSAGE) {
    return apiError(400, "invalid_input", "That message is too long. Keep it under 4,000 characters.");
  }

  const entry = await getSong(slug);
  if (!entry) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
  if (!entry.song) return apiError(400, "song_unreadable", SONG_UNREADABLE_MESSAGE);

  const abort = new AbortController();
  const onAbort = () => abort.abort();
  request.signal.addEventListener("abort", onAbort, { once: true });

  return sseResponse(request.signal, (send, close) => {
    void (async () => {
      try {
        for await (const part of askTutor(slug, message, abort.signal)) {
          if (part.type === "error") {
            console.error(`[api] tutor ${slug}: agent error:`, part.message);
            send({ type: "error", message: tutorErrorMessage(part.message) });
          } else send(part);
        }
      } catch (e) {
        const raw = (e as Error)?.message ?? String(e);
        console.error(`[api] tutor ${slug} failed:`, e);
        send({ type: "error", message: tutorErrorMessage(raw) });
      } finally {
        send({ type: "done" });
        request.signal.removeEventListener("abort", onAbort);
        close();
      }
    })();
    return () => abort.abort();
  });
});
