// @vitest-environment node
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => {} }));

import { parseRange } from "@/lib/sync/range";
import { GET as status } from "../route";
import { GET } from "./route";

describe("parseRange", () => {
  it.each([
    [null, null],
    ["", null],
    ["items=0-1", null],
    ["bytes=-", null],
    ["bytes=0-99", { start: 0, end: 99 }],
    ["bytes=10-", { start: 10, end: 99 }],
    ["bytes=90-500", { start: 90, end: 99 }],
    ["bytes=-10", { start: 90, end: 99 }],
    ["bytes=-500", { start: 0, end: 99 }],
    ["bytes=0-0, 5-9", { start: 0, end: 0 }],
    ["bytes=100-", "unsatisfiable"],
    ["bytes=50-10", "unsatisfiable"],
    ["bytes=-0", "unsatisfiable"],
  ])("%j", (header, want) => {
    expect(parseRange(header, 100)).toEqual(want);
  });
});

/** A temp GT_DATA_DIR with one song (the seed) and a tiny made-up "vocals" file of bytes 0..255. */
describe("GET /api/songs/[slug]/audio/vocals", () => {
  let root: string;
  const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
  const params = (slug: string) => ({ params: Promise.resolve({ slug }) });
  const get = (slug: string, range?: string) =>
    GET(new Request("http://x", { headers: range ? { range } : {} }), params(slug));

  beforeAll(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "gt-vocals-"));
    process.env.GT_DATA_DIR = root;
    for (const slug of ["with-vocals", "no-vocals"]) {
      const dir = path.join(root, "songs", slug);
      await fs.mkdir(dir, { recursive: true });
      await fs.copyFile(path.join(process.cwd(), "seed/songs/capo-study-no-1/song.json"), path.join(dir, "song.json"));
    }
    await fs.mkdir(path.join(root, "songs/with-vocals/audio"), { recursive: true });
    await fs.writeFile(path.join(root, "songs/with-vocals/audio/vocals.m4a"), bytes);
    await fs.writeFile(path.join(root, "songs/with-vocals/audio/vocals.json"), JSON.stringify({ duration: 236 }));
  });
  afterAll(async () => {
    delete process.env.GT_DATA_DIR;
    await fs.rm(root, { recursive: true, force: true });
  });

  it("serves the whole file with its type", async () => {
    const res = await get("with-vocals");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/mp4");
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(res.headers.get("content-length")).toBe("256");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(bytes);
  });

  it("serves a byte range with 206 and Content-Range", async () => {
    const res = await get("with-vocals", "bytes=10-19");
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 10-19/256");
    expect(res.headers.get("content-length")).toBe("10");
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  });

  it("serves an open-ended range to the end", async () => {
    const res = await get("with-vocals", "bytes=250-");
    expect(res.status).toBe(206);
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([250, 251, 252, 253, 254, 255]);
  });

  it("answers 416 for a range past the end", async () => {
    const res = await get("with-vocals", "bytes=300-");
    expect(res.status).toBe(416);
    expect(res.headers.get("content-range")).toBe("bytes */256");
  });

  it("404s with {error, code} when there are no vocals or no song", async () => {
    const a = await get("no-vocals");
    expect(a.status).toBe(404);
    expect(await a.json()).toMatchObject({ code: "not_found" });
    const b = await get("nope");
    expect(b.status).toBe(404);
    expect(await b.json()).toEqual({ error: "We couldn't find that song.", code: "not_found" });
  });

  it("reports whether vocals exist", async () => {
    expect(await (await status(new Request("http://x"), params("with-vocals"))).json()).toEqual({ vocals: true, duration: 236 });
    expect(await (await status(new Request("http://x"), params("no-vocals"))).json()).toEqual({ vocals: false, duration: null });
  });
});
