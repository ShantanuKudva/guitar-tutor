// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => {} }));

import { _resetJobs, createJob, emit } from "@/lib/tutor/jobs";
import { GET } from "./route";

async function readAll(res: Response): Promise<unknown[]> {
  const text = await res.text();
  return text
    .split("\n\n")
    .filter((f) => f.startsWith("data: "))
    .map((f) => JSON.parse(f.slice(6)));
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

describe("GET /api/import/[id]/events", () => {
  beforeEach(() => _resetJobs());

  it("replays earlier events to a late subscriber, streams new ones and closes after done", async () => {
    const id = createJob({ kind: "url", url: "https://example.com" });
    emit(id, { type: "step", step: "save", status: "ok", label: "Saved the link", ms: 3 });
    const res = await GET(new Request("http://x"), params(id));
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    setTimeout(() => {
      emit(id, { type: "step", step: "read", status: "running", label: "Reading the tab" });
      emit(id, { type: "done" });
    }, 5);
    expect(await readAll(res)).toEqual([
      { type: "step", step: "save", status: "ok", label: "Saved the link", ms: 3 },
      { type: "step", step: "read", status: "running", label: "Reading the tab" },
      { type: "done" },
    ]);
  });

  it("replays a finished job in full and closes", async () => {
    const id = createJob({ kind: "url", url: "https://example.com" });
    emit(id, { type: "error", message: "nope", retryable: true });
    const res = await GET(new Request("http://x"), params(id));
    expect(await readAll(res)).toEqual([{ type: "error", message: "nope", retryable: true }]);
  });

  it("reports an unknown job as a retryable error", async () => {
    const res = await GET(new Request("http://x"), params("nope123"));
    expect(await readAll(res)).toEqual([expect.objectContaining({ type: "error", retryable: true })]);
  });
});
