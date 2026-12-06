// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => {} }));
const startImport = vi.fn<(input: unknown) => string>(() => "job1");
vi.mock("@/lib/tutor/import", () => ({ startImport: (input: unknown) => startImport(input) }));

import { POST } from "./route";

function post(fields: Record<string, string | File>) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return POST(new Request("http://x/api/import", { method: "POST", body: form }));
}

describe("POST /api/import notes", () => {
  beforeEach(() => startImport.mockClear());

  it("passes trimmed notes into the job input", async () => {
    const res = await post({ url: "https://example.com/tab", notes: "  The verse is in triplets.  " });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: "job1" });
    expect(startImport).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "url", notes: "The verse is in triplets." }),
    );
  });

  it("leaves notes out when they are empty or missing", async () => {
    await post({ url: "https://example.com/tab", notes: "   " });
    await post({ url: "https://example.com/tab" });
    for (const [input] of startImport.mock.calls) expect(input).not.toHaveProperty("notes");
  });

  it("passes notes with a file", async () => {
    await post({ file: new File(["%PDF"], "tab.pdf"), notes: "6/8 bridge" });
    expect(startImport).toHaveBeenCalledWith(expect.objectContaining({ kind: "file", notes: "6/8 bridge" }));
  });

  it("rejects notes over 2000 characters with a friendly 400", async () => {
    const res = await post({ url: "https://example.com/tab", notes: "a".repeat(2001) });
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain("under 2000 characters");
    expect(startImport).not.toHaveBeenCalled();
  });

  it("accepts exactly 2000 characters", async () => {
    const res = await post({ url: "https://example.com/tab", notes: "a".repeat(2000) });
    expect(res.status).toBe(200);
  });
});
