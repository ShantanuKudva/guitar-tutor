// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/song/store", () => ({ getSong: vi.fn(), saveSync: vi.fn(), dataRoot: () => "/nonexistent-gt-test", isValidSlug: () => true }));
vi.mock("@/lib/sync/run", () => ({ startAutoSync: vi.fn(), readPending: vi.fn(), clearPending: vi.fn(), removeVideoAudio: vi.fn(), adoptVocals: vi.fn(async () => false) }));

import { seedSong } from "@/lib/music/fixtures";
import { getSong, saveSync } from "@/lib/song/store";
import { _resetAutoSyncJobs } from "@/lib/sync/jobs";
import { clearPending, readPending, startAutoSync } from "@/lib/sync/run";
import { POST as accept } from "./[id]/accept/route";
import { GET as events } from "./[id]/events/route";
import { DELETE } from "./[id]/route";
import { GET, POST } from "./route";

const slugParams = (slug: string) => ({ params: Promise.resolve({ slug }) });
const idParams = (slug: string, id: string) => ({ params: Promise.resolve({ slug, id }) });
const postJson = (body: unknown) => new Request("http://x", { method: "POST", body: JSON.stringify(body) });

describe("/api/songs/[slug]/autosync", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    _resetAutoSyncJobs();
    vi.mocked(getSong).mockReset();
    vi.mocked(saveSync).mockReset();
    vi.mocked(readPending).mockReset().mockResolvedValue(null);
    vi.mocked(clearPending).mockReset().mockResolvedValue(false);
    vi.mocked(startAutoSync).mockReset();
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  it("404s every route for an unknown song", async () => {
    vi.mocked(getSong).mockResolvedValue(null);
    const notFound = { error: "We couldn't find that song.", code: "not_found" };
    for (const res of [
      await POST(postJson({ url: "https://youtu.be/dQw4w9WgXcQ" }), slugParams("nope")),
      await GET(new Request("http://x"), slugParams("nope")),
      await accept(postJson({}), idParams("nope", "abc")),
      await DELETE(new Request("http://x", { method: "DELETE" }), idParams("nope", "abc")),
    ]) {
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual(notFound);
    }
    expect(startAutoSync).not.toHaveBeenCalled();
  });

  it("404s accept and discard for a run that doesn't exist", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "s", song: seedSong });
    const a = await accept(postJson({}), idParams("s", "missing"));
    expect(a.status).toBe(404);
    expect((await a.json()).code).toBe("not_found");
    const d = await DELETE(new Request("http://x", { method: "DELETE" }), idParams("s", "missing"));
    expect(d.status).toBe(404);
    expect(saveSync).not.toHaveBeenCalled();
  });

  it("rejects a link that isn't YouTube", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "s", song: seedSong });
    const res = await POST(postJson({ url: "https://vimeo.com/123" }), slugParams("s"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/YouTube link/);
  });

  it("starts a run with the cleaned link", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "s", song: seedSong });
    vi.mocked(startAutoSync).mockReturnValue({ id: "job1" } as never);
    const res = await POST(postJson({ url: "https://youtu.be/dQw4w9WgXcQ?si=x" }), slugParams("s"));
    expect(await res.json()).toEqual({ id: "job1" });
    expect(startAutoSync).toHaveBeenCalledWith("s", "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  });

  it("accepts a saved result: writes sync.json through the store and suggests the record's bpm", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "s", song: seedSong });
    const sync = { version: 1, createdAt: "2026-01-01T00:00:00.000Z", lines: [{ section: 0, line: 0, start: 1.5 }] };
    vi.mocked(readPending).mockResolvedValue({
      id: "r1",
      slug: "s",
      url: "u",
      videoId: "dQw4w9WgXcQ",
      title: "",
      createdAt: "",
      sync,
      report: { tempo: 74.2, lineTempo: null, songBpm: 76, duration: 1, lines: [], summary: {} },
    } as never);
    const res = await accept(postJson({ useRecordTempo: true }), idParams("s", "r1"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sync, vocals: false, bpm: 74 });
    expect(saveSync).toHaveBeenCalledWith("s", sync);
    expect(clearPending).toHaveBeenCalledWith("s", { id: "r1" });
  });

  it("streams a retryable error for an unknown run", async () => {
    const res = await events(new Request("http://x"), idParams("s", "gone"));
    const text = await res.text();
    expect(text).toContain('"type":"error"');
    expect(text).toContain('"retryable":true');
  });
});
