// @vitest-environment node
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getSong, saveSong } from "@/lib/song/store";
import { makeSong } from "./__fixtures__/song";
import { backupSong, listVersions, restoreLatest, versionName } from "./versions";

describe("song versions", () => {
  let dir: string;
  const prev = process.env.GT_DATA_DIR;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "gt-versions-"));
    process.env.GT_DATA_DIR = dir;
  });
  afterEach(async () => {
    process.env.GT_DATA_DIR = prev;
    if (prev === undefined) delete process.env.GT_DATA_DIR;
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("names backups by time without colons", () => {
    expect(versionName("2026-12-05T10:00:00.000Z")).toBe("2026-12-05T10-00-00-000Z.json");
  });

  it("backs up, lists newest first and undoes one step at a time", async () => {
    const v1 = makeSong([[0], [0]]);
    const v2 = makeSong([[1], [0]]);
    const v3 = makeSong([[2], [0]]);
    await saveSong("s", v3);
    await backupSong("s", v1, new Date("2026-01-01T00:00:00.000Z"));
    await backupSong("s", v2, new Date("2026-01-02T00:00:00.000Z"));
    expect((await listVersions("s")).map((v) => v.createdAt)).toEqual(["2026-01-02T00:00:00.000Z", "2026-01-01T00:00:00.000Z"]);

    expect((await restoreLatest("s"))?.version.createdAt).toBe("2026-01-02T00:00:00.000Z");
    expect((await getSong("s"))?.song).toEqual(v2);
    await restoreLatest("s");
    expect((await getSong("s"))?.song).toEqual(v1);
    expect(await restoreLatest("s")).toBeNull();
  });
});
