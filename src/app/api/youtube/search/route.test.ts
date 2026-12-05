// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/sync/youtube", async (orig) => ({ ...(await orig<typeof import("@/lib/sync/youtube")>()), searchYouTube: vi.fn() }));

import { searchYouTube, SyncError, YT_DLP_MISSING } from "@/lib/sync/youtube";
import { GET } from "./route";

describe("GET /api/youtube/search", () => {
  it("needs a title or query", async () => {
    const res = await GET(new Request("http://x/api/youtube/search"));
    expect(res.status).toBe(400);
  });

  it("searches '<artist> <title> official audio' and ranks the artist's upload first", async () => {
    vi.mocked(searchYouTube).mockResolvedValue([
      { id: "aaaaaaaaaaa", url: "u1", title: "Song cover", channel: "Someone", duration: 200 },
      { id: "bbbbbbbbbbb", url: "u2", title: "Song", channel: "Band - Topic", duration: 200 },
    ]);
    const res = await GET(new Request("http://x/api/youtube/search?artist=Band&title=Song&seconds=200"));
    const body = await res.json();
    expect(vi.mocked(searchYouTube).mock.calls[0][0]).toBe("Band Song official audio");
    expect(body.results.map((r: { id: string }) => r.id)).toEqual(["bbbbbbbbbbb", "aaaaaaaaaaa"]);
  });

  it("explains a missing yt-dlp in plain words", async () => {
    vi.mocked(searchYouTube).mockRejectedValue(new SyncError(YT_DLP_MISSING, false));
    const res = await GET(new Request("http://x/api/youtube/search?title=Song"));
    expect(res.status).toBe(424);
    expect(await res.json()).toEqual({ error: YT_DLP_MISSING, code: "upstream_failed" });
  });
});
