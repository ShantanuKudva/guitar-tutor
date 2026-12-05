// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const queryMock = vi.fn();
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  query: (...args: unknown[]) => queryMock(...args),
}));

import { AUTH_MESSAGE, runAgent, type AgentEvent } from "./agent";

function stream(messages: unknown[], opts: { throwAfter?: Error } = {}) {
  const gen = (async function* () {
    for (const m of messages) yield m;
    if (opts.throwAfter) throw opts.throwAfter;
  })();
  return Object.assign(gen, { close: vi.fn() });
}

async function collect(it: AsyncGenerator<AgentEvent>) {
  const out: AgentEvent[] = [];
  for await (const ev of it) out.push(ev);
  return out;
}

const base = {
  prompt: "hi",
  systemPrompt: "sys",
  model: "m",
  tools: [],
  allowedTools: [],
};

describe("runAgent", () => {
  beforeEach(() => {
    queryMock.mockReset();
  });

  it("maps assistant text, tool_use, tool_result and result to events", async () => {
    queryMock.mockReturnValue(
      stream([
        { type: "system", subtype: "init", session_id: "s1" },
        {
          type: "assistant",
          parent_tool_use_id: null,
          session_id: "s1",
          message: { content: [{ type: "text", text: "Here's the shape." }] },
        },
        {
          type: "assistant",
          parent_tool_use_id: null,
          session_id: "s1",
          message: {
            content: [
              {
                type: "tool_use",
                id: "tu1",
                name: "mcp__ui__show_tempo",
                input: { bpm: 60, reason: "slow" },
              },
            ],
          },
        },
        {
          type: "user",
          parent_tool_use_id: null,
          session_id: "s1",
          message: {
            role: "user",
            content: [
              {
                type: "tool_result",
                tool_use_id: "tu1",
                content: [{ type: "text", text: "shown" }],
              },
            ],
          },
        },
        {
          type: "result",
          subtype: "success",
          is_error: false,
          result: "Here's the shape.",
          session_id: "s1",
          structured_output: { a: 1 },
        },
      ]),
    );

    const events = await collect(runAgent(base));
    expect(events).toEqual([
      { type: "text", text: "Here's the shape." },
      {
        type: "tool_use",
        id: "tu1",
        name: "mcp__ui__show_tempo",
        input: { bpm: 60, reason: "slow" },
      },
      { type: "tool_result", toolUseId: "tu1", isError: false, text: "shown" },
      {
        type: "done",
        sessionId: "s1",
        structured: { a: 1 },
        text: "Here's the shape.",
      },
    ]);
  });

  it("always passes settingSources [] and permissionMode dontAsk", async () => {
    queryMock.mockReturnValue(
      stream([
        {
          type: "result",
          subtype: "success",
          is_error: false,
          result: "",
          session_id: "s",
        },
      ]),
    );
    await collect(runAgent({ ...base, maxTurns: 2, resume: "abc" }));
    const { options } = queryMock.mock.calls[0][0];
    expect(options).toMatchObject({
      settingSources: [],
      permissionMode: "dontAsk",
      tools: [],
      allowedTools: [],
      maxTurns: 2,
      resume: "abc",
      systemPrompt: "sys",
      model: "m",
    });
  });

  it("maps an assistant authentication_failed error to the friendly message", async () => {
    queryMock.mockReturnValue(
      stream([
        {
          type: "assistant",
          parent_tool_use_id: null,
          error: "authentication_failed",
          session_id: "s",
          message: {
            content: [
              { type: "text", text: "Invalid API key · Please run /login" },
            ],
          },
        },
      ]),
    );
    expect(await collect(runAgent(base))).toEqual([
      { type: "error", message: AUTH_MESSAGE },
    ]);
  });

  it("maps a thrown auth error and an is_error result to the friendly message", async () => {
    queryMock.mockReturnValue(
      stream([], {
        throwAfter: new Error("Not logged in · Please run /login"),
      }),
    );
    expect(await collect(runAgent(base))).toEqual([
      { type: "error", message: AUTH_MESSAGE },
    ]);

    queryMock.mockReturnValue(
      stream([
        {
          type: "result",
          subtype: "success",
          is_error: true,
          result: "Invalid API key · Please run /login",
          session_id: "s",
        },
      ]),
    );
    expect(await collect(runAgent(base))).toEqual([
      { type: "error", message: AUTH_MESSAGE },
    ]);
  });

  it("reports non-auth errors as-is", async () => {
    queryMock.mockReturnValue(
      stream([
        {
          type: "result",
          subtype: "error_max_turns",
          is_error: true,
          errors: [],
          session_id: "s",
        },
      ]),
    );
    const events = await collect(runAgent(base));
    expect(events).toEqual([
      {
        type: "error",
        message: "The agent ran out of turns before finishing.",
      },
    ]);
  });
});
