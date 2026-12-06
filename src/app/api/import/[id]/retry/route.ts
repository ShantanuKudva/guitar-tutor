import { connection } from "next/server";
import { apiError, withApiErrors } from "@/lib/api/errors";
import { cleanNotes } from "@/lib/import/notes";
import { retryImport } from "@/lib/tutor/import";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Re-runs a failed import from its saved source: optional JSON body { notes } → {id} of the new job.
 * Without notes in the body the saved notes are kept; a notes string replaces them ("" removes them).
 */
export const POST = withApiErrors("POST /api/import/[id]/retry", async (request: Request, { params }: Ctx) => {
  await connection();
  const { id } = await params;

  let notes: string | undefined;
  const text = await request.text().catch(() => "");
  if (text.trim()) {
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return apiError(400, "invalid_input", "Couldn't read the retry request. Try again.");
    }
    const raw = body && typeof body === "object" ? (body as { notes?: unknown }).notes : undefined;
    if (raw !== undefined && raw !== null) {
      if (typeof raw !== "string") return apiError(400, "invalid_input", "Notes for Claude must be text.");
      const cleaned = cleanNotes(raw);
      if (cleaned.error) return apiError(400, "invalid_input", cleaned.error);
      notes = cleaned.notes ?? "";
    }
  }

  let newId: string | null;
  try {
    newId = await retryImport(id, notes);
  } catch (e) {
    console.error(`[api] retry ${id} failed:`, e);
    newId = null;
  }
  if (!newId) {
    return apiError(404, "not_found", "There's nothing saved to retry for this import. Start it again with a link or a file.");
  }
  return Response.json({ id: newId });
});
