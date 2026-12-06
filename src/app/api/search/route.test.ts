// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => {} }));

import { _clearSearchCache } from "@/lib/search/cache";
import { GET } from "./route";

const html = readFileSync(
  path.join(
    __dirname,
    "../../../lib/search/__fixtures__/ug-search-sample.html",
  ),
  "utf8",
);

const fetchMock = vi.fn();
const get = (q?: string) =>
  GET(
    new Request(
      `http://localhost/api/search${q === undefined ? "" : `?q=${encodeURIComponent(q)}`}`,
    ),
  );

describe("GET /api/search", () => {
  beforeEach(() => {
    _clearSearchCache();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("answers 400 for a missing, short or overlong query without calling UG", async () => {
    for (const q of [undefined, "", " a ", "x".repeat(101)]) {
      const res = await get(q);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "invalid_input" });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns grouped results and caches them per query", async () => {
    fetchMock.mockResolvedValue(new Response(html, { status: 200 }));
    const res = await get("  Paper   Lanterns ");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.query).toBe("Paper Lanterns");
    expect(body.songs).toHaveLength(2);
    expect(body.songs[0].versions[0]).toMatchObject({ id: "103", kind: "tab" });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      "https://www.ultimate-guitar.com/search.php?search_type=title&value=Paper+Lanterns",
    );
    expect(init.headers["User-Agent"]).toMatch(/Mozilla/);

    // Same query, different case: served from the cache.
    const again = await get("paper lanterns");
    expect(again.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("answers 502 when UG can't be reached", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    const res = await get("paper lanterns");
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.code).toBe("upstream_failed");
    expect(body.error).toMatch(/Couldn't reach Ultimate Guitar/);
    expect(body.error).not.toMatch(/fetch failed/);
  });

  it("answers 502 when UG returns an error status", async () => {
    fetchMock.mockResolvedValue(new Response("nope", { status: 503 }));
    const res = await get("paper lanterns");
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ code: "upstream_failed" });
  });

  it("answers 502 when the page has no readable results data, and doesn't cache it", async () => {
    fetchMock.mockResolvedValue(
      new Response("<html>Checking your browser</html>", { status: 200 }),
    );
    const res = await get("paper lanterns");
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ code: "upstream_failed" });
    fetchMock.mockResolvedValue(new Response(html, { status: 200 }));
    expect((await get("paper lanterns")).status).toBe(200);
  });

  it("reads a 404 page that still carries an empty result set", async () => {
    const empty = readFileSync(
      path.join(
        __dirname,
        "../../../lib/search/__fixtures__/ug-search-empty.html",
      ),
      "utf8",
    );
    fetchMock.mockResolvedValue(new Response(empty, { status: 404 }));
    const res = await get("zzqx");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ songs: [], total: 0 });
  });
});
