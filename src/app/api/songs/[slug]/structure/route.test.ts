// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/song/store", () => ({
  getSong: vi.fn(),
  getSync: vi.fn(),
  saveSong: vi.fn(),
  saveSync: vi.fn(),
  dataRoot: () => "/nonexistent-gt-test",
  isValidSlug: () => true,
}));
vi.mock("@/lib/structure/run", async () => {
  const actual = await vi.importActual<typeof import("@/lib/structure/run")>("@/lib/structure/run");
  return { ...actual, startStructureFit: vi.fn(), readStructurePending: vi.fn(), clearStructurePending: vi.fn(), readRecordAnalysis: vi.fn() };
});
vi.mock("@/lib/rhythm/versions", () => ({ listVersions: vi.fn(async () => []), backupSong: vi.fn(async () => "2026-01-01T00-00-00-000Z.json") }));

import { songFingerprint } from "@/lib/rhythm/run";
import { backupSong } from "@/lib/rhythm/versions";
import { getSong, getSync, saveSong, saveSync } from "@/lib/song/store";
import { makeStructSong, syncFromBars } from "@/lib/structure/__fixtures__/song";
import { _resetStructureJobs } from "@/lib/structure/jobs";
import { clearStructurePending, readRecordAnalysis, readStructurePending, startStructureFit } from "@/lib/structure/run";
import { POST as accept } from "./[id]/accept/route";
import { GET as events } from "./[id]/events/route";
import { DELETE } from "./[id]/route";
import { GET, POST } from "./route";

const song = makeStructSong({ v: ["A", "B"] }, ["v", "v"], [
  { pass: 0, lyric: "first line here" },
  { pass: 1, lyric: "second line here" },
]);
const sync = syncFromBars(song, [2, 2]);
const slugParams = (slug: string) => ({ params: Promise.resolve({ slug }) });
const idParams = (slug: string, id: string) => ({ params: Promise.resolve({ slug, id }) });
const post = () => new Request("http://x", { method: "POST" });
const timing = { cutSec: 0, holdSec: 0, cutSegments: 0, holdSegments: 0 };
const pending = (base: string) => ({
  id: "f1",
  slug: "s",
  videoId: "aaaaaaaaaaa",
  createdAt: "x",
  report: { overall: 1, lines: [], summary: {} },
  song,
  base,
  timing: { before: timing, after: timing },
  resync: true,
});
const words = { duration: 30, tempo: 60, beats: [0, 1, 2], words: [{ w: "first", start: 1, end: 1.5 }] };

describe("/api/songs/[slug]/structure", () => {
  beforeEach(() => {
    _resetStructureJobs();
    vi.mocked(getSong).mockReset();
    vi.mocked(getSync).mockReset().mockResolvedValue(null);
    vi.mocked(saveSong).mockReset();
    vi.mocked(saveSync).mockReset();
    vi.mocked(startStructureFit).mockReset();
    vi.mocked(readStructurePending).mockReset().mockResolvedValue(null);
    vi.mocked(clearStructurePending).mockReset().mockResolvedValue(false);
    vi.mocked(readRecordAnalysis).mockReset().mockResolvedValue({ videoId: null, words: null, beats: null });
    vi.mocked(backupSong).mockClear();
  });

  it("404s every route for an unknown song", async () => {
    vi.mocked(getSong).mockResolvedValue(null);
    for (const res of [
      await POST(post(), slugParams("nope")),
      await GET(new Request("http://x"), slugParams("nope")),
      await accept(post(), idParams("nope", "f1")),
      await DELETE(new Request("http://x", { method: "DELETE" }), idParams("nope", "f1")),
    ]) {
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "We couldn't find that song.", code: "not_found" });
    }
    expect(startStructureFit).not.toHaveBeenCalled();
  });

  it("400s with needs_sync when the song has no sync", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "s", song });
    const res = await POST(post(), slugParams("s"));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Run Auto-sync first, so the app knows where each line starts in the record.", code: "needs_sync" });
    expect(startStructureFit).not.toHaveBeenCalled();
  });

  it("starts a fit and reports status", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "s", song });
    vi.mocked(getSync).mockResolvedValue(sync);
    vi.mocked(startStructureFit).mockReturnValue({ id: "job1" } as never);
    expect(await (await POST(post(), slugParams("s"))).json()).toEqual({ id: "job1" });
    expect(await (await GET(new Request("http://x"), slugParams("s"))).json()).toEqual({ synced: true, running: null, pending: null, versions: 0 });
  });

  it("replays a saved result over SSE, and says when a fit is gone", async () => {
    vi.mocked(readStructurePending).mockResolvedValue(pending("x") as never);
    const text = await (await events(new Request("http://x"), idParams("s", "f1"))).text();
    expect(text).toContain('"type":"report"');
    expect(text).toContain('"type":"done"');
    const gone = await (await events(new Request("http://x"), idParams("s", "other"))).text();
    expect(gone).toContain("This structure fit isn't running any more");
  });

  it("404s accept and discard for a fit that doesn't exist", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "s", song });
    expect((await accept(post(), idParams("s", "missing"))).status).toBe(404);
    expect((await DELETE(new Request("http://x", { method: "DELETE" }), idParams("s", "missing"))).status).toBe(404);
    expect(saveSong).not.toHaveBeenCalled();
  });

  it("accepts: backs up song and sync, saves, then re-derives the sync from the cached words", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "s", song });
    vi.mocked(getSync).mockResolvedValue(sync);
    vi.mocked(readStructurePending).mockResolvedValue(pending(songFingerprint(song)) as never);
    vi.mocked(readRecordAnalysis).mockResolvedValue({ videoId: "aaaaaaaaaaa", words, beats: null });
    const res = await accept(post(), idParams("s", "f1"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ saved: true, backup: "2026-01-01T00-00-00-000Z.json", resynced: true });
    expect(backupSong).toHaveBeenCalledWith("s", song, expect.any(Date), sync);
    expect(saveSong).toHaveBeenCalledWith("s", song);
    expect(vi.mocked(backupSong).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(saveSong).mock.invocationCallOrder[0]);
    expect(saveSync).toHaveBeenCalledTimes(1);
    expect(vi.mocked(saveSync).mock.calls[0][1].lines.length).toBe(2);
    expect(clearStructurePending).toHaveBeenCalledWith("s", "f1");
  });

  it("keeps the old sync when the words aren't cached, and says to re-sync", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "s", song });
    vi.mocked(getSync).mockResolvedValue(sync);
    vi.mocked(readStructurePending).mockResolvedValue(pending(songFingerprint(song)) as never);
    const res = await accept(post(), idParams("s", "f1"));
    expect(await res.json()).toEqual({ saved: true, backup: "2026-01-01T00-00-00-000Z.json", resynced: false, note: "Re-sync to refresh timing." });
    expect(saveSync).not.toHaveBeenCalled();
  });

  it("409s accept when the song changed since the fit", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "s", song });
    vi.mocked(readStructurePending).mockResolvedValue(pending("stale") as never);
    const res = await accept(post(), idParams("s", "f1"));
    expect(res.status).toBe(409);
    expect(saveSong).not.toHaveBeenCalled();
  });

  it("discards a saved result", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "s", song });
    vi.mocked(clearStructurePending).mockResolvedValue(true);
    const res = await DELETE(new Request("http://x", { method: "DELETE" }), idParams("s", "f1"));
    expect(res.status).toBe(204);
  });
});
