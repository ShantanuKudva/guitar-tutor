import { connection } from "next/server";
import { apiError, withApiErrors } from "@/lib/api/errors";
import { retryImport } from "@/lib/tutor/import";

type Ctx = { params: Promise<{ id: string }> };

/** Re-runs a failed import from its saved source: → {id} of the new job. */
export const POST = withApiErrors("POST /api/import/[id]/retry", async (_request: Request, { params }: Ctx) => {
  await connection();
  const { id } = await params;
  let newId: string | null;
  try {
    newId = await retryImport(id);
  } catch (e) {
    console.error(`[api] retry ${id} failed:`, e);
    newId = null;
  }
  if (!newId) {
    return apiError(404, "not_found", "There's nothing saved to retry for this import. Start it again with a link or a file.");
  }
  return Response.json({ id: newId });
});
