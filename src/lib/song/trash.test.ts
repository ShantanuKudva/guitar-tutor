// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import seed from "../../../seed/songs/capo-study-no-1/song.json";
import type { Song } from "./schema";
import {
  deleteSong,
  ensureSeeded,
  getLesson,
  getSong,
  listSongs,
  listTrash,
  restoreSong,
  saveSong,
  SongExistsError,
} from "./store";

let dir: string;
const prev = process.env.GT_DATA_DIR;
const song = seed as unknown as Song;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "gt-trash-"));
  process.env.GT_DATA_DIR = dir;
});
afterEach(async () => {
  if (prev === undefined) delete process.env.GT_DATA_DIR;
  else process.env.GT_DATA_DIR = prev;
  await fs.rm(dir, { recursive: true, force: true });
});

describe("store trash", () => {
  it("moves a song folder to trash/<slug>__<timestamp> and lists it", async () => {
    await saveSong("my-song", song, { lesson: "# hi" });
    const id = await deleteSong("my-song");
    expect(id).toMatch(/^my-song__\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/);
    expect(await getSong("my-song")).toBeNull();
    expect(await listSongs()).toEqual([]);
    expect(
      await fs.readFile(path.join(dir, "trash", id!, "lesson.md"), "utf8"),
    ).toBe("# hi");
    const trash = await listTrash();
    expect(trash).toHaveLength(1);
    expect(trash[0]).toMatchObject({
      id,
      slug: "my-song",
      title: "Capo Study No. 1",
    });
    expect(Number.isFinite(Date.parse(trash[0].deletedAt))).toBe(true);
  });

  it("returns null for unknown or malformed slugs", async () => {
    expect(await deleteSong("nope")).toBeNull();
    expect(await deleteSong("../etc")).toBeNull();
    expect(await listTrash()).toEqual([]);
  });

  it("deletes a broken song too, keeping the title it could read", async () => {
    await fs.mkdir(path.join(dir, "songs", "broken"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "songs", "broken", "song.json"),
      JSON.stringify({ meta: { title: "Hotel California" } }),
    );
    const id = await deleteSong("broken");
    expect((await listTrash())[0]).toMatchObject({
      id,
      slug: "broken",
      title: "Hotel California",
    });
  });

  it("restores a song with everything in its folder", async () => {
    await saveSong("my-song", song, { lesson: "# hi" });
    const id = (await deleteSong("my-song"))!;
    expect(await restoreSong(id)).toBe("my-song");
    expect((await getSong("my-song"))?.song?.meta.title).toBe(
      "Capo Study No. 1",
    );
    expect(await getLesson("my-song")).toBe("# hi");
    expect(await listTrash()).toEqual([]);
  });

  it("returns null when restoring an unknown or malformed id", async () => {
    expect(await restoreSong("my-song__2026-12-06T10-00-00-000Z")).toBeNull();
    expect(await restoreSong("../../etc")).toBeNull();
    expect(await restoreSong("my-song")).toBeNull();
  });

  it("refuses to restore over a song with the same slug, and keeps the trashed copy", async () => {
    await saveSong("my-song", song);
    const id = (await deleteSong("my-song"))!;
    await saveSong("my-song", song);
    await expect(restoreSong(id)).rejects.toBeInstanceOf(SongExistsError);
    expect((await listTrash()).map((t) => t.id)).toEqual([id]);
  });

  it("keeps two deletes of the same slug apart, newest first", async () => {
    await saveSong("my-song", song);
    const a = (await deleteSong("my-song"))!;
    await saveSong("my-song", song);
    const b = (await deleteSong("my-song"))!;
    expect(a).not.toBe(b);
    expect((await listTrash()).map((t) => t.id)).toEqual([b, a]);
  });

  it("doesn't bring a deleted seed song back on the next seeding", async () => {
    await ensureSeeded();
    expect((await listSongs()).map((s) => s.slug)).toEqual(["capo-study-no-1"]);
    await deleteSong("capo-study-no-1");
    await ensureSeeded();
    expect(await listSongs()).toEqual([]);
    // And it can still come back through Undo.
    expect(await restoreSong((await listTrash())[0].id)).toBe(
      "capo-study-no-1",
    );
  });
});
