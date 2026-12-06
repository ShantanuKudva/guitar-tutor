import { validateSong } from "@/lib/song/schema";
// @vitest-environment node
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent, RunAgentOptions } from "./agent";

type FakeTool = { name: string; handler: (args: unknown) => Promise<{ content: { text: string }[]; isError?: boolean }> };

vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  tool: (name: string, _d: string, _s: unknown, handler: FakeTool["handler"]) => ({ name, handler }),
  createSdkMcpServer: (o: { name: string; tools: FakeTool[] }) => ({ type: "sdk", name: o.name, tools: o.tools }),
  query: () => {
    throw new Error("no real Claude calls in tests");
  },
}));

const runAgentMock = vi.fn<(opts: RunAgentOptions) => AsyncGenerator<AgentEvent>>();
vi.mock("./agent", async (orig) => ({
  ...(await orig<typeof import("./agent")>()),
  runAgent: (opts: RunAgentOptions) => runAgentMock(opts),
}));
vi.mock("./auth", () => ({ checkAuth: vi.fn(async () => ({ ok: true })) }));
vi.mock("./lesson", () => ({ writeLesson: vi.fn(async () => "## Techniques\n- thumb\n") }));
vi.mock("./ug", async (orig) => ({
  ...(await orig<typeof import("./ug")>()),
  fetchUltimateGuitar: vi.fn(async () => ({
    title: "Capo Study No. 1",
    artist: "Guitar Tutor",
    tabText: "e|--0--|\nB|--1--|",
    capo: 1,
  })),
}));

import { checkAuth } from "./auth";
import { createSaveSongHandler, draftWarnings, MAX_SAVE_ATTEMPTS, runImport, SAVE_SONG_TOOL } from "./import";
import { _resetJobs, createJob, getJob, type ImportEvent } from "./jobs";
import { AUTH_MESSAGE } from "./agent";
import { testTune } from "@/lib/import/__fixtures__/musicxml";

const seedPath = path.join(process.cwd(), "seed/songs/capo-study-no-1/song.json");
const loadSeed = async () => JSON.parse(await fs.readFile(seedPath, "utf8"));

function brokenSong(seed: Record<string, unknown>) {
  const s = structuredClone(seed) as { riffs: { length: number; chords: { name: string }[] }[] };
  s.riffs[0].length = 66; // not a multiple of 4
  s.riffs[0].chords[1].name = "Fmaj9"; // not defined in chords
  return s;
}

let dir: string;
const prevDir = process.env.GT_DATA_DIR;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "gt-import-"));
  process.env.GT_DATA_DIR = dir;
  runAgentMock.mockReset();
  _resetJobs();
});
afterEach(async () => {
  if (prevDir === undefined) delete process.env.GT_DATA_DIR;
  else process.env.GT_DATA_DIR = prevDir;
  await fs.rm(dir, { recursive: true, force: true });
});

describe("save_song handler", () => {
  it("accepts the seed song and hands it to onValid", async () => {
    const onValid = vi.fn(async () => {});
    const { handler, state } = createSaveSongHandler(onValid);
    const r = await handler({ song: await loadSeed() });
    expect(r.isError).toBeFalsy();
    expect(r.content[0].text).toBe("saved");
    expect(onValid).toHaveBeenCalledOnce();
    expect(state).toMatchObject({ attempts: 1, failures: 0 });
    expect(state.song?.meta.title).toBe("Capo Study No. 1");
  });

  it("accepts a song passed as a JSON string", async () => {
    const { handler, state } = createSaveSongHandler(async () => {});
    await handler({ song: JSON.stringify(await loadSeed()) });
    expect(state.song).toBeDefined();
  });

  it("accepts riffs with notes in any order (sorts them) and without formatVersion", async () => {
    const seed = await loadSeed();
    delete seed.formatVersion;
    seed.riffs[0].notes.reverse();
    const { handler, state } = createSaveSongHandler(async () => {});
    const r = await handler({ song: seed });
    expect(r.content[0].text).toBe("saved");
    expect(state.song?.formatVersion).toBe(2);
    const slots = state.song!.riffs[0].notes.map((n) => n.slot);
    expect(slots).toEqual([...slots].sort((a, b) => a - b));
  });

  it("still accepts a song written the v1 way (tab rows), migrating it to notes", async () => {
    const v1 = JSON.parse(await fs.readFile(path.join(process.cwd(), "src/lib/song/__fixtures__/seed-v1.json"), "utf8"));
    const { handler, state } = createSaveSongHandler(async () => {});
    const r = await handler({ song: v1 });
    expect(r.content[0].text).toBe("saved");
    expect(state.song?.riffs[0]).not.toHaveProperty("rows");
    expect(state.song?.riffs[0].notes.length).toBeGreaterThan(0);
  });

  it("rejects two notes on one string at the same slot", async () => {
    const seed = await loadSeed();
    seed.riffs[2].notes.push({ ...seed.riffs[2].notes[0], fret: 7 });
    const { handler } = createSaveSongHandler(async () => {});
    const r = await handler({ song: seed });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/two notes on string \d at slot 0/);
  });

  it("rejects a broken song with readable errors and counts attempts", async () => {
    const onValid = vi.fn(async () => {});
    const { handler, state } = createSaveSongHandler(onValid);
    const bad = brokenSong(await loadSeed());
    const r = await handler({ song: bad });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('riffs[0].chords[1].name: chord "Fmaj9" is not defined in chords');
    expect(r.content[0].text).toContain("riffs[0].length: length 66 is not a multiple of 4; a riff ends on a beat (a 4/4 bar is 16 slots)");
    expect(r.content[0].text).toContain("2 attempts left");
    const n = (validateSong(bad, { strict: true }) as { errors: string[] }).errors.length;
    expect(n).toBeGreaterThanOrEqual(2);
    expect(state).toMatchObject({ attempts: 1, failures: 1, errorsReported: n });

    await handler({ song: bad });
    const third = await handler({ song: bad });
    expect(third.content[0].text).toContain("No attempts left");
    expect(state.failures).toBe(MAX_SAVE_ATTEMPTS);
    const fourth = await handler({ song: await loadSeed() });
    expect(fourth.isError).toBe(true);
    expect(onValid).not.toHaveBeenCalled();
  });
});

function getHandler(opts: RunAgentOptions) {
  const server = opts.mcpServers?.gt as unknown as { tools: FakeTool[] };
  return server.tools.find((t) => t.name === "save_song")!.handler;
}

/** A fake agent that calls save_song once per song given. */
function fakeAgent(songs: unknown[], finalText = "Saved.") {
  return async function* (opts: RunAgentOptions): AsyncGenerator<AgentEvent> {
    const handler = getHandler(opts);
    let i = 0;
    for (const song of songs) {
      const id = `tu_${i++}`;
      yield { type: "tool_use", id, name: SAVE_SONG_TOOL, input: { song } };
      const r = await handler({ song });
      yield { type: "tool_result", toolUseId: id, isError: !!r.isError, text: r.content[0].text };
    }
    yield { type: "text", text: finalText };
    yield { type: "done", sessionId: "s1", text: finalText };
  };
}

async function runAndCollect(id: string): Promise<ImportEvent[]> {
  await runImport(id);
  return getJob(id)!.events;
}

describe("runImport", () => {
  it("runs save → read → build → lesson → draft → done for an Ultimate Guitar link", async () => {
    const seed = await loadSeed();
    seed.meta.estimated = ["bpm"];
    runAgentMock.mockImplementation(fakeAgent([brokenSong(seed), seed]));
    const id = createJob({ kind: "url", url: "https://tabs.ultimate-guitar.com/tab/x/y-123", instrument: "acoustic" });
    const events = await runAndCollect(id);

    const order = events.map((e) => (e.type === "step" ? `${e.step}:${e.status}` : e.type));
    const firstOk = (s: string) => order.indexOf(`${s}:ok`);
    expect(firstOk("save")).toBeGreaterThanOrEqual(0);
    expect(firstOk("save")).toBeLessThan(firstOk("read"));
    expect(firstOk("read")).toBeLessThan(firstOk("build"));
    expect(firstOk("build")).toBeLessThan(firstOk("lesson"));
    expect(order.slice(-2)).toEqual(["draft", "done"]);

    const details = events.flatMap((e) => (e.type === "step" && e.step === "build" ? [e.detail] : []));
    const n = (validateSong(brokenSong(seed), { strict: true }) as { errors: string[] }).errors.length;
    expect(details).toContain(`attempt 2 · fixing ${n} schema errors`);
    const buildOk = events.find((e) => e.type === "step" && e.step === "build" && e.status === "ok");
    expect(buildOk).toMatchObject({ label: "Built the song", detail: expect.stringContaining(`2 attempts · fixed ${n} schema errors`) });
    expect(buildOk && "ms" in buildOk && typeof buildOk.ms).toBe("number");

    const draft = events.find((e) => e.type === "draft");
    expect(draft).toMatchObject({
      lesson: expect.stringContaining("Techniques"),
      warnings: ["Tempo wasn't in the source; Claude estimated 76 bpm"],
    });
    expect(draft && "song" in draft && draft.song.meta.source).toBe("https://tabs.ultimate-guitar.com/tab/x/y-123");

    // The agent got the tab text in its prompt and no built-in tools.
    const opts = runAgentMock.mock.calls[0][0];
    expect(opts.tools).toEqual([]);
    expect(opts.allowedTools).toEqual([SAVE_SONG_TOOL]);
    expect(opts.prompt).toContain("e|--0--|");

    const imp = path.join(dir, "imports", id);
    await expect(fs.readFile(path.join(imp, "source", "url.txt"), "utf8")).resolves.toContain("ultimate-guitar.com");
    await expect(fs.readFile(path.join(imp, "source", "tab.txt"), "utf8")).resolves.toContain("e|--0--|");
    await expect(fs.readFile(path.join(imp, "song.json"), "utf8")).resolves.toContain("Capo Study No. 1");
    expect(getJob(id)!.status).toBe("draft");
  });

  it("gives a file import only a Read rule scoped to the import folder", async () => {
    runAgentMock.mockImplementation(fakeAgent([await loadSeed()]));
    const id = createJob({ kind: "file", fileName: "tab.pdf", data: Buffer.from("%PDF") });
    await runImport(id);
    const opts = runAgentMock.mock.calls[0][0];
    expect(opts.tools).toEqual(["Read"]);
    expect(opts.allowedTools).toEqual([`Read(/${path.join(dir, "imports", id)}/**)`, SAVE_SONG_TOOL]);
    expect(opts.cwd).toBe(path.join(dir, "imports", id));
    expect(opts.prompt).toContain(path.join(dir, "imports", id, "source", "tab.pdf"));
  });

  it("fails after 3 bad attempts, emits a retryable error and moves the import to failed/", async () => {
    const bad = brokenSong(await loadSeed());
    runAgentMock.mockImplementation(fakeAgent([bad, bad, bad, bad]));
    const id = createJob({ kind: "url", url: "https://tabs.ultimate-guitar.com/tab/x/y-1" });
    const events = await runAndCollect(id);

    const last = events[events.length - 1];
    expect(last).toMatchObject({ type: "error", retryable: true, message: "Claude couldn't turn this sheet into a playable song. Try a different version of the tab." });
    // The failure itself (error event and the failed step) carries no engineering words.
    const failure = events.filter((e) => e.type === "error" || (e.type === "step" && e.status === "error"));
    expect(JSON.stringify(failure)).not.toMatch(/schema/i);
    expect(events.some((e) => e.type === "draft" || e.type === "done")).toBe(false);
    expect(events).toContainEqual(expect.objectContaining({ type: "step", step: "build", status: "error" }));
    // The agent's 4th call never happened: the loop stopped after the 3rd failure.
    await expect(fs.access(path.join(dir, "imports", id))).rejects.toThrow();
    const err = await fs.readFile(path.join(dir, "imports", "failed", id, "error.txt"), "utf8");
    expect(err).toContain("after 3 attempts");
    await expect(fs.readFile(path.join(dir, "imports", "failed", id, "source", "url.txt"), "utf8")).resolves.toContain("y-1");
  });

  it("uses the agent's CANNOT_IMPORT line as the error message", async () => {
    runAgentMock.mockImplementation(
      fakeAgent([], "CANNOT_IMPORT: The tab is cut off on the right. Take the photo again with the whole page in frame."),
    );
    const id = createJob({ kind: "file", fileName: "photo.jpg", data: Buffer.from("jpg") });
    const events = await runAndCollect(id);
    expect(events[events.length - 1]).toMatchObject({
      type: "error",
      message: "The tab is cut off on the right. Take the photo again with the whole page in frame.",
    });
  });

  it("imports a MusicXML file on the server: read → build → lesson → draft, Claude only picks categories", async () => {
    runAgentMock.mockImplementation(async function* (): AsyncGenerator<AgentEvent> {
      yield { type: "done", sessionId: "s1", structured: { categories: ["fingerpicking", "arpeggios"], difficulty: 2 } };
    });
    const id = createJob({ kind: "file", fileName: "test-tune.musicxml", data: Buffer.from(testTune()), instrument: "acoustic" });
    const events = await runAndCollect(id);

    const order = events.map((e) => (e.type === "step" ? `${e.step}:${e.status}` : e.type));
    expect(order).toEqual([
      "save:running",
      "save:ok",
      "read:running",
      "read:ok",
      "build:running",
      "build:ok",
      "lesson:running",
      "lesson:ok",
      "draft",
      "done",
    ]);
    expect(events[2]).toMatchObject({ label: "Reading the MusicXML file" });
    expect(events[3]).toMatchObject({ label: "Read the MusicXML file", detail: "Acoustic Guitar · 4 bars · 80 bpm · 4/4" });

    // one short, tool-less structured call with no lyrics in the prompt
    expect(runAgentMock).toHaveBeenCalledOnce();
    const opts = runAgentMock.mock.calls[0][0];
    expect(opts).toMatchObject({ tools: [], allowedTools: [], maxTurns: 1, outputFormat: { type: "json_schema" } });
    expect(opts.mcpServers).toBeUndefined();
    expect(opts.prompt).toContain("80 bpm");
    expect(opts.prompt).not.toMatch(/\bla la\b|\blo lo\b/);

    const draft = events.find((e) => e.type === "draft");
    if (!draft || draft.type !== "draft") throw new Error("no draft");
    expect(draft.song.meta).toMatchObject({ categories: ["fingerpicking", "arpeggios"], difficulty: 2, source: "test-tune.musicxml" });
    expect(validateSong(draft.song, { strict: true }).ok).toBe(true);
    expect(draft.warnings).toContain("2 triplet notes were rounded to the nearest 16th note");
    expect(draft.warnings).toContain("Claude picked the categories (fingerpicking, arpeggios) and the difficulty (2 of 5)");
    expect(draft.track).toBeUndefined(); // one track only
    await expect(fs.readFile(path.join(dir, "imports", id, "song.json"), "utf8")).resolves.toContain("Test Tune");
  });

  it("keeps the guessed categories when the category call fails", async () => {
    runAgentMock.mockImplementation(async function* (): AsyncGenerator<AgentEvent> {
      yield { type: "error", message: "network down" };
    });
    const id = createJob({ kind: "file", fileName: "tune.xml", data: Buffer.from(testTune()) });
    const events = await runAndCollect(id);
    const draft = events.find((e) => e.type === "draft");
    if (!draft || draft.type !== "draft") throw new Error("no draft");
    expect(draft.song.meta.categories.length).toBeGreaterThan(0);
    expect(draft.warnings).toContain("Claude couldn't pick the categories and difficulty this time; check them before saving");
  });

  it("fails a broken Guitar Pro file in the read step without retrying", async () => {
    const id = createJob({ kind: "file", fileName: "broken.gp5", data: Buffer.from("not really a gp5 file") });
    const events = await runAndCollect(id);
    expect(events).toContainEqual(expect.objectContaining({ type: "step", step: "read", status: "error", label: "Reading the Guitar Pro file" }));
    expect(events[events.length - 1]).toMatchObject({ type: "error", retryable: false, message: expect.stringContaining("Guitar Pro or MusicXML") });
    expect(runAgentMock).not.toHaveBeenCalled();
  });

  it("stops before doing anything when Claude isn't signed in", async () => {
    vi.mocked(checkAuth).mockResolvedValueOnce({ ok: false, message: AUTH_MESSAGE });
    const id = createJob({ kind: "url", url: "https://example.com/tab" });
    const events = await runAndCollect(id);
    expect(events).toEqual([{ type: "error", message: AUTH_MESSAGE, retryable: true }]);
    expect(runAgentMock).not.toHaveBeenCalled();
  });
});

describe("draftWarnings", () => {
  it("explains each estimated field", async () => {
    const seed = await loadSeed();
    seed.meta.estimated = ["bpm", "difficulty", "mystery"];
    expect(draftWarnings(seed)).toEqual([
      "Tempo wasn't in the source; Claude estimated 76 bpm",
      "Claude estimated the difficulty (2 of 5)",
      "Claude estimated mystery",
    ]);
  });

describe("normalizeRows", () => {
  it("pads short tab rows to the longest row and keeps the closing bar", async () => {
    const { normalizeRows } = await import("./import");
    const song = { riffs: [{ rows: ["--0--|", "--1----|", "-2-|", "------|", "--|", "---0---|"] }] };
    const out = normalizeRows(song) as typeof song;
    const lens = new Set(out.riffs[0].rows.map((r) => r.length));
    expect(lens.size).toBe(1);
    expect(out.riffs[0].rows.every((r) => r.endsWith("|"))).toBe(true);
    expect(out.riffs[0].rows[1]).toBe("--1----|");
  });
});

describe("countLyricLines", () => {
  it("counts only lines sung under a chord line, not notes or credits", async () => {
    const { countLyricLines } = await import("./import");
    const text = [
      "Tabbed by someone from the radio version",
      "Let the open strings ring through the whole verse",
      "[Verse]",
      "Am          G",
      "walking down the river road",
      "C           F",
      "counting every stone I see",
      "G           C",
      "paper boats and broken oars",
      "F           G",
      "carry all the light to me",
      "",
      "e|--0--1--|",
      "Play this part twice before the chorus starts",
    ].join("\n");
    expect(countLyricLines(text)).toBe(4);
    // without chords over the words, every wordy line counts
    expect(countLyricLines("walking down the river road\ncounting every stone I see\npaper boats and broken oars")).toBe(3);
  });
});
});
