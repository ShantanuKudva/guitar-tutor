// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.fn();
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  query: (...args: unknown[]) => queryMock(...args),
}));

import { AUTH_MESSAGE } from "./agent";
import { checkAuth, resetAuthCache } from "./auth";

function stream(messages: unknown[]) {
  const gen = (async function* () {
    for (const m of messages) yield m;
  })();
  return Object.assign(gen, { close: vi.fn() });
}

describe("checkAuth", () => {
  beforeEach(() => {
    queryMock.mockReset();
    resetAuthCache();
  });

  it("returns ok and caches the result", async () => {
    queryMock.mockReturnValue(
      stream([
        {
          type: "result",
          subtype: "success",
          is_error: false,
          result: "OK",
          session_id: "a",
        },
      ]),
    );
    expect(await checkAuth()).toEqual({ ok: true });
    expect(await checkAuth()).toEqual({ ok: true });
    expect(queryMock).toHaveBeenCalledTimes(1);
  });

  it("returns the friendly message on auth failure", async () => {
    queryMock.mockReturnValue(
      stream([
        {
          type: "result",
          subtype: "success",
          is_error: true,
          result: "Invalid API key · Please run /login",
          session_id: "a",
        },
      ]),
    );
    expect(await checkAuth()).toEqual({ ok: false, message: AUTH_MESSAGE });
  });
});
