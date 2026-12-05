// HTTP Range parsing for serving audio (pure). Only single byte ranges; a multi-range request gets the
// first range, which browsers' <audio> never asks for anyway.

export type ByteRange = { start: number; end: number };

/**
 * Parses a Range header against a file of `size` bytes.
 * - null: no usable Range header (serve the whole file with 200)
 * - "unsatisfiable": answer 416 with `Content-Range: bytes * /size`
 * - {start, end}: inclusive byte offsets for a 206
 */
export function parseRange(header: string | null | undefined, size: number): ByteRange | "unsatisfiable" | null {
  if (!header) return null;
  const m = header.trim().match(/^bytes=\s*(\d*)\s*-\s*(\d*)\s*(?:,.*)?$/i);
  if (!m) return null;
  const [, a, b] = m;
  if (a === "" && b === "") return null;
  if (size <= 0) return "unsatisfiable";
  if (a === "") {
    // suffix: the last N bytes
    const n = Number(b);
    if (n === 0) return "unsatisfiable";
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(a);
  const end = b === "" ? size - 1 : Math.min(Number(b), size - 1);
  if (start >= size || end < start) return "unsatisfiable";
  return { start, end };
}
