import { connection } from "next/server";
import { withApiErrors } from "@/lib/api/errors";
import { getAutoSyncJob, isTerminal, subscribeAutoSync } from "@/lib/sync/jobs";
import { readPending } from "@/lib/sync/run";
import { sseResponse } from "@/lib/tutor/sse";

type Ctx = { params: Promise<{ slug: string; id: string }> };

const GONE = "This Auto-sync run isn't going any more. Paste the link and analyse it again.";

/**
 * Progress for one Auto-sync run: step events (download → transcribe → beats → align), then
 * {type: "report", report, sync, ...} and {type: "done"}, or {type: "error", message, retryable}.
 * Replays everything so far. A run that finished before a server restart replays its saved report.
 */
export const GET = withApiErrors("GET /api/songs/[slug]/autosync/[id]/events", async (request: Request, { params }: Ctx) => {
  await connection();
  const { slug, id } = await params;
  const job = getAutoSyncJob(id);
  if (!job || job.slug !== slug) {
    const pending = await readPending(slug).catch(() => null);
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
    const unsubscribe = subscribeAutoSync(id, (ev) => {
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
