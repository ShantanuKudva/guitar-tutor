// @vitest-environment node
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => {} }));

import { seedSong } from "@/lib/music/fixtures";
import { saveSong } from "@/lib/song/store";
import { DELETE, GET, PUT } from "./route";

const params = (slug: string) => ({ params: Promise.resolve({ slug }) });
const put = (slug: string, body: unknown) =>
  PUT(new Request("http://x", { method: "PUT", body: JSON.stringify(body) }), params(slug));
const sync = {
  version: 1,
  createdAt: "2026-12-05T10:00:00.000Z",
  lines: [
    { section: 0, line: 0, start: 1.5 },
    { section: 1, line: 0, start: 17 },
  ],
};

let dir: string;
const prev = process.env.GT_DATA_DIR;
let warn: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "gt-sync-route-"));
  process.env.GT_DATA_DIR = dir;
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  warn.mockRestore();
  if (prev === undefined) delete process.env.GT_DATA_DIR;
  else process.env.GT_DATA_DIR = prev;
  await fs.rm(dir, { recursive: true, force: true });
});

describe("/api/songs/[slug]/sync", () => {
  it("returns 404 {error, code} for an unknown song on every method", async () => {
    for (const res of [
      await GET(new Request("http://x"), params("nope")),
      await put("nope", sync),
      await DELETE(new Request("http://x", { method: "DELETE" }), params("nope")),
    ]) {
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "We couldn't find that song.", code: "not_found" });
    }
  });

  it("saves, reads and clears a sync", async () => {
    await saveSong("study", seedSong);
    expect(await (await GET(new Request("http://x"), params("study"))).json()).toEqual({ sync: null });
    const res = await put("study", sync);
    expect(res.status).toBe(200);
    expect(await (await GET(new Request("http://x"), params("study"))).json()).toEqual({ sync });
    const del = await DELETE(new Request("http://x", { method: "DELETE" }), params("study"));
    expect(del.status).toBe(204);
    expect(await (await GET(new Request("http://x"), params("study"))).json()).toEqual({ sync: null });
  });

  it("rejects a malformed sync or one that points at missing lines with 400 invalid_input", async () => {
    await saveSong("study", seedSong);
    const bad = await put("study", { version: 1, lines: "soon" });
    expect(bad.status).toBe(400);
    expect((await bad.json()).code).toBe("invalid_input");
    const missing = await put("study", { ...sync, lines: [{ section: 7, line: 0, start: 1 }] });
    expect(missing.status).toBe(400);
    const body = await missing.json();
    expect(body.code).toBe("invalid_input");
    expect(body.error).not.toMatch(/section|lines\[/);
  });
});
