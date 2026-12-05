import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import { Readable } from "node:stream";
import { connection } from "next/server";
import { apiError, SONG_NOT_FOUND_MESSAGE, withApiErrors } from "@/lib/api/errors";
import { getSong } from "@/lib/song/store";
import { parseRange } from "@/lib/sync/range";
import { vocalsFile } from "@/lib/sync/run";

type Ctx = { params: Promise<{ slug: string }> };

const NO_VOCALS = "This song has no vocals yet. Auto-sync it from YouTube and accept the result.";

function stream(file: string, start: number, end: number, signal: AbortSignal): ReadableStream<Uint8Array> {
  const node = createReadStream(file, { start, end });
  signal.addEventListener("abort", () => node.destroy(), { once: true });
  return Readable.toWeb(node) as ReadableStream<Uint8Array>;
}

/**
 * The accepted recording's vocals (audio/mp4, AAC). Supports Range requests so <audio> can seek:
 * 206 with Content-Range for a range, 416 when it can't be satisfied, 200 for the whole file.
 * 404 {error, code} when there are no vocals.
 */
export const GET = withApiErrors("GET /api/songs/[slug]/audio/vocals", async (request: Request, { params }: Ctx) => {
  await connection();
  const { slug } = await params;
  if (!(await getSong(slug))) return apiError(404, "not_found", SONG_NOT_FOUND_MESSAGE);
  const file = vocalsFile(slug);
  let size: number;
  let mtime: Date;
  try {
    const st = await fs.stat(file);
    size = st.size;
    mtime = st.mtime;
  } catch {
    return apiError(404, "not_found", NO_VOCALS);
  }
  const base = {
    "Content-Type": "audio/mp4",
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-cache",
    "Last-Modified": mtime.toUTCString(),
  };
  const range = parseRange(request.headers.get("range"), size);
  if (range === "unsatisfiable") {
    return new Response(null, { status: 416, headers: { ...base, "Content-Range": `bytes */${size}` } });
  }
  if (!range) {
    return new Response(size ? stream(file, 0, size - 1, request.signal) : null, {
      status: 200,
      headers: { ...base, "Content-Length": String(size) },
    });
  }
  return new Response(stream(file, range.start, range.end, request.signal), {
    status: 206,
    headers: {
      ...base,
      "Content-Length": String(range.end - range.start + 1),
      "Content-Range": `bytes ${range.start}-${range.end}/${size}`,
    },
  });
});
