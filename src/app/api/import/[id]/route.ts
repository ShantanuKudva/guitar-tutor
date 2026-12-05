import fs from "node:fs/promises";
import { connection } from "next/server";
import { apiError, withApiErrors } from "@/lib/api/errors";
import { failedImportDir, importDir } from "@/lib/song/store";
import { deleteJob } from "@/lib/tutor/jobs";

type Ctx = { params: Promise<{ id: string }> };

/** Discards an import: stops it if running and removes its files. */
export const DELETE = withApiErrors("DELETE /api/import/[id]", async (_request: Request, { params }: Ctx) => {
  await connection();
  const { id } = await params;
  let dirs: string[];
  try {
    dirs = [importDir(id), failedImportDir(id)];
  } catch {
    return apiError(404, "not_found", "That import couldn't be found. It may already be gone.");
  }
  deleteJob(id);
  await Promise.all(dirs.map((d) => fs.rm(d, { recursive: true, force: true })));
  return new Response(null, { status: 204 });
});
