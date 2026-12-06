// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => {} }));
const retryImport = vi.fn<(id: string, notes?: string) => Promise<string | null>>(async () => "job2");
vi.mock("@/lib/tutor/import", () => ({
  retryImport: (id: string, notes?: string) => retryImport(id, notes),
}));

import { POST } from "./route";

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (body?: unknown) =>
  POST(
    new Request("http://x", {
      method: "POST",
      ...(body === undefined
        ? {}
        : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    }),
    params("job1"),
  );

describe("POST /api/import/[id]/retry notes", () => {
  beforeEach(() => retryImport.mockClear());

  it("keeps the saved notes when no notes are sent", async () => {
    const res = await post();
    expect(await res.json()).toEqual({ id: "job2" });
    expect(retryImport).toHaveBeenCalledWith("job1", undefined);
  });

  it("passes new, trimmed notes", async () => {
    await post({ notes: "  Bends on the B string  " });
    expect(retryImport).toHaveBeenCalledWith("job1", "Bends on the B string");
  });

  it("passes an empty string to remove the notes", async () => {
    await post({ notes: "   " });
    expect(retryImport).toHaveBeenCalledWith("job1", "");
  });

  it("rejects notes over 2000 characters", async () => {
    const res = await post({ notes: "a".repeat(2001) });
    expect(res.status).toBe(400);
    expect(retryImport).not.toHaveBeenCalled();
  });
});
