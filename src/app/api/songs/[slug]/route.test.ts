// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

vi.mock("next/server", () => ({ connection: async () => {} }));

import seed from "../../../../../seed/songs/capo-study-no-1/song.json";
import type { Song } from "@/lib/song/schema";
import { getSong, listTrash, saveSong } from "@/lib/song/store";
import { POST as restore } from "../trash/[id]/restore/route";
import { DELETE } from "./route";

let dir: string;
const prev = process.env.GT_DATA_DIR;
const song = seed as unknown as Song;

const del = (slug: string) =>
  DELETE(new Request("http://x", { method: "DELETE" }), {
    params: Promise.resolve({ slug }),
  });
const undo = (id: string) =>
  restore(new Request("http://x", { method: "POST" }), {
    params: Promise.resolve({ id }),
  });

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "gt-delete-route-"));
  process.env.GT_DATA_DIR = dir;
});
afterEach(async () => {
  if (prev === undefined) delete process.env.GT_DATA_DIR;
  else process.env.GT_DATA_DIR = prev;
  await fs.rm(dir, { recursive: true, force: true });
});

describe("DELETE /api/songs/[slug]", () => {
  it("returns 404 not_found for an unknown song", async () => {
    const res = await del("nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      error: "We couldn't find that song.",
      code: "not_found",
    });
  });

  it("moves the song to the trash and returns its trash id", async () => {
    await saveSong("my-song", song);
    const res = await del("my-song");
    expect(res.status).toBe(200);
    const { trashId } = await res.json();
    expect(trashId).toMatch(/^my-song__/);
    expect(await getSong("my-song")).toBeNull();
    expect((await listTrash()).map((t) => t.id)).toEqual([trashId]);
  });

  it("returns 500 server_error without detail when the move fails", async () => {
    await saveSong("my-song", song);
    const spy = vi
      .spyOn(fs, "rename")
      .mockRejectedValueOnce(
        new Error("EACCES: permission denied, rename '/data/songs/my-song'"),
      );
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await del("my-song");
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.code).toBe("server_error");
    expect(JSON.stringify(body)).not.toMatch(/EACCES|data\/songs/);
    spy.mockRestore();
    logged.mockRestore();
  });
});

describe("POST /api/songs/trash/[id]/restore", () => {
  it("returns 404 not_found for an unknown trash id", async () => {
    const res = await undo("my-song__2026-12-06T10-00-00-000Z");
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: "not_found" });
  });

  it("puts the song back: 200 {slug}", async () => {
    await saveSong("my-song", song);
    const { trashId } = await (await del("my-song")).json();
    const res = await undo(trashId);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ slug: "my-song" });
    expect((await getSong("my-song"))?.song).toBeDefined();
  });

  it("returns 409 conflict with a plain message when the slug is taken again", async () => {
    await saveSong("my-song", song);
    const { trashId } = await (await del("my-song")).json();
    await saveSong("my-song", song);
    const res = await undo(trashId);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body).toEqual({
      error:
        "A song with the same name is already in your library, so this one can't come back.",
      code: "conflict",
    });
  });
});
