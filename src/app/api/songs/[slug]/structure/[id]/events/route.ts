import { connection } from "next/server";
import { withApiErrors } from "@/lib/api/errors";
import { getStructureJob, isTerminal, subscribeStructure } from "@/lib/structure/jobs";
import { readStructurePending } from "@/lib/structure/run";
import { sseResponse } from "@/lib/tutor/sse";

type Ctx = { params: Promise<{ slug: string; id: string }> };

const GONE = "This structure fit isn't running any more. Start it again.";

/**
 * Progress for one structure fit: step events (read → measure → plan), then {type: "report", report, song, ...}
 * and {type: "done"}, or {type: "error", message, retryable}. Replays everything so far. A fit that finished
 * before a server restart replays its saved report.
 */
export const GET = withApiErrors("GET /api/songs/[slug]/structure/[id]/events", async (request: Request, { params }: Ctx) => {
  await connection();
  const { slug, id } = await params;
  const job = getStructureJob(id);
  if (!job || job.slug !== slug) {
    const pending = await readStructurePending(slug).catch(() => null);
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
    const unsubscribe = subscribeStructure(id, (ev) => {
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
