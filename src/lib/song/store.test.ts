// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import seed from "../../../seed/songs/capo-study-no-1/song.json";
import type { Song } from "./schema";
import {
  dataRoot,
  ensureSeeded,
  failedImportDir,
  clearSync,
  getChat,
  getLesson,
  getSong,
  getSync,
  importDir,
  listSongs,
  moveImportToFailed,
  moveImportToSong,
  saveChat,
  saveLesson,
  saveSong,
  saveSync,
  slugify,
} from "./store";

let dir: string;
const prev = process.env.GT_DATA_DIR;
const song = seed as unknown as Song;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "gt-store-"));
  process.env.GT_DATA_DIR = dir;
});
afterEach(async () => {
  if (prev === undefined) delete process.env.GT_DATA_DIR;
  else process.env.GT_DATA_DIR = prev;
  await fs.rm(dir, { recursive: true, force: true });
});

describe("store", () => {
  it("uses GT_DATA_DIR as the root", () => {
    expect(dataRoot()).toBe(dir);
  });

  it("slugifies title and artist", () => {
    expect(slugify("Capo Study No. 1", "Guitar Tutor")).toBe("capo-study-no-1-guitar-tutor");
    expect(slugify("Café Étude!", "Ünder 52")).toBe("cafe-etude-under-52");
    expect(slugify("  ", "")).toBe("song");
  });

  it("seeds once", async () => {
    await ensureSeeded();
    const list = await listSongs();
    expect(list.map((x) => x.slug)).toEqual(["capo-study-no-1"]);
    expect(list[0].song?.meta.title).toBe("Capo Study No. 1");
    await fs.rm(path.join(dir, "songs", "capo-study-no-1"), { recursive: true });
    await ensureSeeded();
    expect(await listSongs()).toEqual([]);
  });

  it("round-trips a song with lesson, source and chat", async () => {
    await saveSong("my-song", song, { lesson: "# Lesson", source: [{ name: "tab.txt", data: "e|---" }] });
    expect((await getSong("my-song"))?.song).toEqual(song);
    expect(await getLesson("my-song")).toBe("# Lesson");
    expect(await fs.readFile(path.join(dir, "songs", "my-song", "source", "tab.txt"), "utf8")).toBe("e|---");
    await saveLesson("my-song", "# New");
    expect(await getLesson("my-song")).toBe("# New");
    expect(await getChat("my-song")).toEqual({ messages: [] });
    await saveChat("my-song", { sessionId: "abc", messages: [{ role: "user", text: "hi" }] });
    expect(await getChat("my-song")).toEqual({ sessionId: "abc", messages: [{ role: "user", text: "hi" }] });
    expect(await getSong("missing")).toBeNull();
    expect(await getLesson("missing")).toBeNull();
  });

  it("refuses to save an invalid song", async () => {
    const bad = structuredClone(song);
    bad.riffs[0].slots = [16, 8, 8, 16, 15];
    await expect(saveSong("bad", bad)).rejects.toThrow(/riffs\[0\]\.slots/);
  });

  it("reports an invalid song.json as an error entry", async () => {
    await saveSong("good", song);
    await fs.mkdir(path.join(dir, "songs", "broken"), { recursive: true });
    await fs.writeFile(path.join(dir, "songs", "broken", "song.json"), JSON.stringify({ meta: { title: "x" } }));
    await fs.mkdir(path.join(dir, "songs", "garbled"), { recursive: true });
    await fs.writeFile(path.join(dir, "songs", "garbled", "song.json"), "{not json");
    const list = await listSongs();
    expect(list.map((x) => x.slug)).toEqual(["broken", "garbled", "good"]);
    expect(list[0].error).toMatch(/meta\./);
    expect(list[0].song).toBeUndefined();
    expect(list[1].error).toMatch(/JSON/);
    expect(list[2].song).toBeDefined();
    expect((await getSong("broken"))?.error).toBeTruthy();
  });

  it("rejects unsafe slugs", async () => {
    await expect(saveSong("../evil", song)).rejects.toThrow(/slug/);
    expect(await getSong("../evil")).toBeNull();
  });

  it("moves import folders to failed or into a song", async () => {
    await fs.mkdir(importDir("job1"), { recursive: true });
    await fs.writeFile(path.join(importDir("job1"), "input.html"), "<html>");
    await moveImportToFailed("job1", "validation failed");
    expect(await fs.readFile(path.join(failedImportDir("job1"), "input.html"), "utf8")).toBe("<html>");
    expect(await fs.readFile(path.join(failedImportDir("job1"), "error.txt"), "utf8")).toBe("validation failed");
    await expect(fs.access(importDir("job1"))).rejects.toThrow();

    await fs.mkdir(importDir("job2"), { recursive: true });
    await fs.writeFile(path.join(importDir("job2"), "input.pdf"), "pdf");
    await saveSong("imported", song);
    await moveImportToSong("job2", "imported");
    expect(await fs.readFile(path.join(dir, "songs", "imported", "source", "input.pdf"), "utf8")).toBe("pdf");
    await expect(fs.access(importDir("job2"))).rejects.toThrow();
  });

  it("saves, reads and clears sync.json next to song.json", async () => {
    await saveSong("study", song);
    expect(await getSync("study")).toBeNull();
    const sync = {
      version: 1 as const,
      createdAt: "2026-12-05T10:00:00.000Z",
      lines: [
        { section: 0, line: 0, start: 2.5 },
        { section: 1, line: 0, start: 19.1 },
      ],
      end: 90,
    };
    await saveSync("study", sync);
    expect(await getSync("study")).toEqual(sync);
    // song.json is untouched
    expect(JSON.parse(await fs.readFile(path.join(dir, "songs", "study", "song.json"), "utf8"))).toEqual(song);
    await clearSync("study");
    expect(await getSync("study")).toBeNull();
    await clearSync("study"); // no file: still fine
  });

  it("treats an invalid sync.json as none and warns", async () => {
    await saveSong("study", song);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const file = path.join(dir, "songs", "study", "sync.json");
    await fs.writeFile(file, "{not json");
    expect(await getSync("study")).toBeNull();
    await fs.writeFile(file, JSON.stringify({ version: 1, lines: [{ section: 0, line: 0, start: "soon" }] }));
    expect(await getSync("study")).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
    await expect(saveSync("study", { version: 1, createdAt: "x", lines: [{ section: 0, line: 0, start: -1 }] })).rejects.toThrow();
  });
});
