import { connection } from "next/server";
import { withApiErrors } from "@/lib/api/errors";
import { getJob, isTerminal, subscribe } from "@/lib/tutor/jobs";
import { sseResponse } from "@/lib/tutor/sse";

/** Progress for one import. Replays every event so far, then streams new ones; closes after done or error. */
export const GET = withApiErrors("GET /api/import/[id]/events", async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
  await connection();
  const { id } = await params;
  if (!getJob(id)) {
    return sseResponse(request.signal, (send, close) => {
      send({ type: "error", message: "This import isn't running any more. Start it again from the Import dialog.", retryable: true });
      close();
    });
  }
  return sseResponse(request.signal, (send, close) => {
    let ended = false;
    const unsubscribe = subscribe(id, (ev) => {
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
