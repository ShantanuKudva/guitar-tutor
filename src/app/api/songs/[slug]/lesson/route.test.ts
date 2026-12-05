// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/song/store", () => ({ getSong: vi.fn(), saveLesson: vi.fn() }));
vi.mock("@/lib/tutor/lesson", () => ({ writeLesson: vi.fn() }));

import { getSong } from "@/lib/song/store";
import { seedSong } from "@/lib/music/fixtures";
import { AUTH_MESSAGE } from "@/lib/tutor/agent";
import { writeLesson } from "@/lib/tutor/lesson";
import { GET as tutorGET } from "../tutor/route";
import { POST } from "./route";

const params = (slug: string) => ({ params: Promise.resolve({ slug }) });
const post = (slug: string) => POST(new Request("http://x", { method: "POST" }), params(slug));

describe("API errors: /api/songs/[slug]/lesson", () => {
  let logged: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.mocked(getSong).mockReset();
    vi.mocked(writeLesson).mockReset();
    logged = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => logged.mockRestore());

  it("returns 404 {error, code} for an unknown song", async () => {
    vi.mocked(getSong).mockResolvedValue(null);
    const res = await post("nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "We couldn't find that song.", code: "not_found" });
  });

  it("returns 500 server_error when something throws, and logs the cause", async () => {
    vi.mocked(getSong).mockRejectedValue(new Error("EACCES: permission denied, open '/data/songs/x/song.json'"));
    const res = await post("x");
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: "Something went wrong on our side. Try again in a moment.", code: "server_error" });
    expect(JSON.stringify(body)).not.toMatch(/EACCES|song\.json/);
    expect(logged).toHaveBeenCalled();
  });

  it("returns 400 song_unreadable for a damaged song, without the technical reason", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "x", error: "meta.bpm: expected number" });
    const res = await post("x");
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("song_unreadable");
    expect(body.error).not.toMatch(/schema|meta\.bpm|json/i);
  });

  it("maps a sign-in failure from Claude to 503 auth_required", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "x", song: seedSong });
    vi.mocked(writeLesson).mockRejectedValue(new Error(AUTH_MESSAGE));
    const res = await post("x");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: AUTH_MESSAGE, code: "auth_required" });
  });

  it("maps any other Claude failure to 502 upstream_failed", async () => {
    vi.mocked(getSong).mockResolvedValue({ slug: "x", song: seedSong });
    vi.mocked(writeLesson).mockRejectedValue(new Error("The agent hit an error while running. stack at foo.ts:12"));
    const res = await post("x");
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.code).toBe("upstream_failed");
    expect(body.error).not.toMatch(/agent|stack|\.ts/);
  });
});

describe("API errors: GET /api/songs/[slug]/tutor", () => {
  it("returns 404 {error, code} for an unknown song", async () => {
    vi.mocked(getSong).mockResolvedValue(null);
    const res = await tutorGET(new Request("http://x"), params("nope"));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: "not_found" });
  });
});
