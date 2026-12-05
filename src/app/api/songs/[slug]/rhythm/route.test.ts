// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/song/store", () => ({ getSong: vi.fn(), getSync: vi.fn(), saveSong: vi.fn(), dataRoot: () => "/nonexistent-gt-test", isValidSlug: () => true }));
vi.mock("@/lib/rhythm/run", async () => {
  const actual = await vi.importActual<typeof import("@/lib/rhythm/run")>("@/lib/rhythm/run");
  return { ...actual, startRhythmFix: vi.fn(), readRhythmPending: vi.fn(), clearRhythmPending: vi.fn(), rhythmBlocker: vi.fn() };
});
vi.mock("@/lib/rhythm/versions", () => ({ listVersions: vi.fn(async () => []), restoreLatest: vi.fn(), backupSong: vi.fn(async () => "2026-01-01T00-00-00-000Z.json") }));

import { _resetRhythmJobs } from "@/lib/rhythm/jobs";
import { clearRhythmPending, readRhythmPending, rhythmBlocker, songFingerprint, startRhythmFix } from "@/lib/rhythm/run";
import { backupSong, restoreLatest } from "@/lib/rhythm/versions";
import { getSong, getSync, saveSong } from "@/lib/song/store";
import { makeSong } from "@/lib/rhythm/__fixtures__/song";
import { GET as versionsGet, POST as versionsPost } from "../versions/route";
import { POST as accept } from "./[id]/accept/route";
import { DELETE } from "./[id]/route";
import { GET, POST } from "./route";

const song = makeSong([[0, 4], [0, 4]]);
const slugParams = (slug: string) => ({ params: Promise.resolve({ slug }) });
const idParams = (slug: string, id: string) => ({ params: Promise.resolve({ slug, id }) });
const post = () => new Request("http://x", { method: "POST" });
const pending = (base: string) => ({ id: "r1", slug: "s", videoId: "aaaaaaaaaaa", createdAt: "x", report: { riffs: [], summary: {} }, song, base, stem: "guitar" });

describe("/api/songs/[slug]/rhythm", () => {
  beforeEach(() => {
    _resetRhythmJobs();
    vi.mocked(getSong).mockReset();
    vi.mocked(getSync).mockReset().mockResolvedValue(null);
    vi.mocked(saveSong).mockReset();
    vi.mocked(startRhythmFix).mockReset();
    vi.mocked(readRhythmPending).mockReset().mockResolvedValue(null);
    vi.mocked(clearRhythmPending).mockReset().mockResolvedValue(false);
    vi.mocked(rhythmBlocker).mockReset().mockResolvedValue(null);
    vi.mocked(backupSong).mockClear();
    vi.mocked(restoreLatest).mockReset().mockResolvedValue(null);
  });

  it("404s every route for an unknown song", async () => {
    vi.mocked(getSong).mockResolvedValue(null);
    for (const res of [
      await POST(post(), slugParams("nope")),
      await GET(new Request("http://x"), slugParams("nope")),
      await accept(post(), idParams("nope", "r1")),
      await DELETE(new Request("http://x", { method: "DELETE" }), idParams("nope", "r1")),
      await versionsGet(new Request("http://x"), slugParams("nope")),
      await versionsPost(post(), slugParams("nope")),
    ]) {
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "We couldn't find that song.", code: "not_found" });
    }
    expect(startRhythmFix).not.toHaveBeenCalled();
  });

  it("400s with needs_sync before Auto-sync has been accepted", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "s", song });
    vi.mocked(rhythmBlocker).mockResolvedValue("needs_sync");
    const res = await POST(post(), slugParams("s"));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Run Auto-sync first, so the app knows where each bar is in the record.", code: "needs_sync" });
    expect(startRhythmFix).not.toHaveBeenCalled();
  });

  it("400s when the record's audio is gone", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "s", song });
    vi.mocked(rhythmBlocker).mockResolvedValue("needs_audio");
    const res = await POST(post(), slugParams("s"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/Run Auto-sync again/);
  });

  it("starts a fix", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "s", song });
    vi.mocked(startRhythmFix).mockReturnValue({ id: "job1" } as never);
    const res = await POST(post(), slugParams("s"));
    expect(await res.json()).toEqual({ id: "job1" });
  });

  it("reports status", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "s", song });
    vi.mocked(getSync).mockResolvedValue({ version: 1, createdAt: "x", lines: [] });
    const res = await GET(new Request("http://x"), slugParams("s"));
    expect(await res.json()).toEqual({ synced: true, running: null, pending: null, versions: 0 });
  });

  it("404s accept and discard for a fix that doesn't exist", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "s", song });
    expect((await accept(post(), idParams("s", "missing"))).status).toBe(404);
    expect((await DELETE(new Request("http://x", { method: "DELETE" }), idParams("s", "missing"))).status).toBe(404);
    expect(saveSong).not.toHaveBeenCalled();
  });

  it("accepts: backs up the current song, then saves the fitted one", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "s", song });
    vi.mocked(readRhythmPending).mockResolvedValue(pending(songFingerprint(song)) as never);
    const res = await accept(post(), idParams("s", "r1"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ saved: true, backup: "2026-01-01T00-00-00-000Z.json" });
    expect(backupSong).toHaveBeenCalledWith("s", song);
    expect(saveSong).toHaveBeenCalledWith("s", song);
    expect(vi.mocked(backupSong).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(saveSong).mock.invocationCallOrder[0]);
    expect(clearRhythmPending).toHaveBeenCalledWith("s", "r1");
  });

  it("409s accept when the song changed since the fit", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "s", song });
    vi.mocked(readRhythmPending).mockResolvedValue(pending("stale") as never);
    const res = await accept(post(), idParams("s", "r1"));
    expect(res.status).toBe(409);
    expect(saveSong).not.toHaveBeenCalled();
  });

  it("404s undo when there is no backup", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "s", song });
    const res = await versionsPost(post(), slugParams("s"));
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("There's no earlier version of this song to go back to.");
  });
});
