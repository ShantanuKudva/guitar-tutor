import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchJson, friendlyError, HttpError, MESSAGES } from "./http";

describe("friendlyError", () => {
  it.each([
    ["offline (status 0)", 0, null, MESSAGES.offline],
    ["413", 413, { error: "raw", code: "too_large" }, MESSAGES.tooLarge],
    ["too_large code", 400, { error: "raw", code: "too_large" }, MESSAGES.tooLarge],
    ["429", 429, null, MESSAGES.rateLimited],
    ["rate_limited code", 400, { code: "rate_limited" }, MESSAGES.rateLimited],
    ["503", 503, null, MESSAGES.signIn],
    ["auth_required code", 401, { error: "raw", code: "auth_required" }, MESSAGES.signIn],
    ["500 hides the body", 500, { error: "TypeError: x is undefined", code: "server_error" }, MESSAGES.server],
    ["502", 502, { error: "upstream", code: "upstream_failed" }, MESSAGES.server],
    ["404 uses the server's words", 404, { error: "We couldn't find that song.", code: "not_found" }, "We couldn't find that song."],
    ["400 uses the server's words", 400, { error: "Type a question for the tutor.", code: "invalid_input" }, "Type a question for the tutor."],
    ["4xx without a body", 400, null, MESSAGES.generic],
    ["4xx with a non-string error", 400, { error: { issues: [] } }, MESSAGES.generic],
  ])("%s", (_label, status, body, expected) => {
    expect(friendlyError(status, body)).toBe(expected);
  });

  it("never mentions status codes", () => {
    for (const status of [0, 400, 401, 404, 413, 429, 500, 502, 503]) {
      expect(friendlyError(status, null)).not.toMatch(/\d{3}/);
    }
  });
});

describe("fetchJson", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("turns a network failure into the offline message", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(fetchJson("/api/x")).rejects.toMatchObject({ message: MESSAGES.offline, status: 0, retryable: true });
  });

  it("throws an HttpError with the friendly message and code", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "That file is huge", code: "too_large" }), { status: 413 })),
    );
    const err = await fetchJson("/api/import").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 413, code: "too_large", message: MESSAGES.tooLarge, retryable: false });
  });

  it("returns the parsed body on success", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "abc" }))));
    await expect(fetchJson<{ id: string }>("/api/import")).resolves.toEqual({ id: "abc" });
  });
});
