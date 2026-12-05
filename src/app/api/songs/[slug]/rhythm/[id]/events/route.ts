import { connection } from "next/server";
import { withApiErrors } from "@/lib/api/errors";
import { getRhythmJob, isTerminal, subscribeRhythm } from "@/lib/rhythm/jobs";
import { readRhythmPending } from "@/lib/rhythm/run";
import { sseResponse } from "@/lib/tutor/sse";

type Ctx = { params: Promise<{ slug: string; id: string }> };

const GONE = "This rhythm fix isn't running any more. Start it again.";

/**
 * Progress for one rhythm fix: step events (separate → onsets → fit), then {type: "report", report, song, ...}
 * and {type: "done"}, or {type: "error", message, retryable}. Replays everything so far. A fix that finished
 * before a server restart replays its saved report.
 */
export const GET = withApiErrors("GET /api/songs/[slug]/rhythm/[id]/events", async (request: Request, { params }: Ctx) => {
  await connection();
  const { slug, id } = await params;
  const job = getRhythmJob(id);
  if (!job || job.slug !== slug) {
    const pending = await readRhythmPending(slug).catch(() => null);
    return sseResponse(request.signal, (send, close) => {
      if (pending && pending.id === id) {
        send({ type: "report", ...pending });
        send({ type: "done" });
      } else send({ type: "error", message: GONE, retryable: true });
      close();
    });
  }
  return sseResponse(request.signal, (send, close) => {
    let ended = false;
    const unsubscribe = subscribeRhythm(id, (ev) => {
      send(ev);
      if (isTerminal(ev)) {
        ended = true;
        queueMicrotask(close);
      }
    });
    if (ended) {
      unsubscribe();
      close();
    }
    return unsubscribe;
  });
});
