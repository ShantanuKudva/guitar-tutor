import { connection } from "next/server";
import { apiError, withApiErrors } from "@/lib/api/errors";
import { InstrumentSchema } from "@/lib/song/schema";
import type { ImportInput } from "@/lib/tutor/jobs";
import { startImport } from "@/lib/tutor/import";
import { cleanNotes } from "@/lib/import/notes";

// Route handlers run on the Node.js runtime by default; with cacheComponents on, Next.js
// rejects `runtime`/`dynamic` exports, so connection() marks these handlers request-time.

const MAX_FILE_BYTES = 20 * 1024 * 1024;

const bad = (error: string) => apiError(400, "invalid_input", error);

/** Starts an import: multipart {url | file, instrument?, notes?} → {id}. */
export const POST = withApiErrors("POST /api/import", async (request: Request) => {
  await connection();
  let form: FormData;
  try {
    form = await request.formData();
  } catch (e) {
    console.error("[api] POST /api/import: unreadable form data", e);
    return bad("Add a tab link or a file to import.");
  }

  const rawInstrument = form.get("instrument");
  let instrument: ImportInput["instrument"];
  if (typeof rawInstrument === "string" && rawInstrument.trim()) {
    const parsed = InstrumentSchema.safeParse(rawInstrument.trim().toLowerCase());
    if (!parsed.success) return bad("Pick acoustic or electric.");
    instrument = parsed.data;
  }

  const cleaned = cleanNotes(form.get("notes"));
  if (cleaned.error) return bad(cleaned.error);
  const notes = cleaned.notes ? { notes: cleaned.notes } : {};

  const url = form.get("url");
  const file = form.get("file");

  if (typeof url === "string" && url.trim()) {
    let parsed: URL;
    try {
      parsed = new URL(url.trim());
    } catch {
      return bad("That doesn't look like a link. Paste the full address, starting with https://");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return bad("Paste a web link that starts with https://");
    return Response.json({ id: startImport({ kind: "url", url: parsed.toString(), instrument, ...notes }) });
  }

  if (file && typeof file !== "string") {
    if (file.size === 0) return bad("That file is empty. Choose another one.");
    if (file.size > MAX_FILE_BYTES) return apiError(413, "too_large", "That file is too big. Use a PDF, photo, Guitar Pro or MusicXML file under 20 MB.");
    const data = Buffer.from(await file.arrayBuffer());
    return Response.json({ id: startImport({ kind: "file", fileName: file.name || "upload", data, instrument, ...notes }) });
  }

  return bad("Add a tab link or a file to import.");
});
