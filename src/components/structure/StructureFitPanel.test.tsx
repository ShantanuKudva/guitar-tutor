import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeStructSong } from "@/lib/structure/__fixtures__/song";
import type { StructureResult } from "@/lib/structure/jobs";
import { StructureFitPanel, timingText } from "./StructureFitPanel";

const json = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body });

const pending: StructureResult = {
  id: "f1",
  slug: "s",
  videoId: "aaaaaaaaaaa",
  createdAt: "2026-01-01T00:00:00.000Z",
  song: makeStructSong({ v: ["A", "B"] }, ["v"], [{ pass: 0, lyric: "made up words" }]),
  base: "x",
  resync: true,
  timing: { before: { cutSec: 24.57, holdSec: 7.59, cutSegments: 7, holdSegments: 3 }, after: { cutSec: 0.6, holdSec: 0.2, cutSegments: 1, holdSegments: 1 } },
  report: {
    overall: 1,
    lines: [
      { section: 0, line: 0, sectionName: "Intro", preview: "Instrumental", sheetBars: 4, recordBars: 2, recordBarsExact: 1.88, action: "remove", actionText: "removed 2 bars: A B", confidence: 0.76, flagged: false },
      { section: 1, line: 0, sectionName: "Verse", preview: "made up words", sheetBars: 3, recordBars: 4, recordBarsExact: 4.1, action: "add", actionText: "added 1 bar of A", confidence: 0.8, flagged: false },
      { section: 1, line: 1, sectionName: "Verse", preview: "more made up", sheetBars: 2, recordBars: 2, recordBarsExact: 2, action: "match", actionText: "matches", confidence: 1, flagged: false },
      {
        section: 1,
        line: 2,
        sectionName: "Verse",
        preview: "still more words",
        sheetBars: 3,
        recordBars: 3,
        recordBarsExact: 2.5,
        action: "flagged",
        actionText: "left as written",
        confidence: 0,
        flagged: true,
        reason: "The record plays about 2.5 bars here, too close to halfway to tell. Check by ear.",
      },
    ],
    summary: { lines: 4, matchedBefore: 1, matchedAfter: 3, added: 1, removed: 2, flagged: 1, text: "Matched 3 of 4 lines to the record: added 1 bar, removed 2 bars. 1 line was left as written: check it by ear." },
  },
};

const fetchMock = vi.fn();

describe("StructureFitPanel", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders nothing for a song without a sync or backups", async () => {
    fetchMock.mockResolvedValue(json(200, { synced: false, running: null, pending: null, versions: 0 }));
    const { container } = render(<StructureFitPanel slug="s" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("offers the fit once the song has a sync", async () => {
    fetchMock.mockResolvedValue(json(200, { synced: true, running: null, pending: null, versions: 0 }));
    render(<StructureFitPanel slug="s" />);
    expect(await screen.findByRole("button", { name: "Fit structure to recording" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo last fix" })).not.toBeInTheDocument();
  });

  it("shows a result waiting for review, line by line, and accepts it", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/songs/s/structure") return json(200, { synced: true, running: null, pending, versions: 0 });
      if (url === "/api/songs/s/structure/f1/accept") return json(200, { saved: true, backup: "b.json", resynced: true });
      return json(404, {});
    });
    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(<StructureFitPanel slug="s" onSaved={onSaved} />);
    expect(await screen.findByTestId("structure-summary")).toHaveTextContent("Matched 3 of 4 lines to the record");
    expect(screen.getByTestId("structure-timing")).toHaveTextContent("Synced playback now: cuts 25 s, holds 7.6 s");
    expect(screen.getByTestId("structure-timing")).toHaveTextContent("With this: cuts 0.6 s, holds 0.2 s");
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toHaveTextContent("Intro");
    expect(rows[0]).toHaveTextContent("4 → 2");
    expect(within(rows[0]).getByText("removed 2 bars: A B")).toHaveAttribute("data-action", "remove");
    expect(within(rows[1]).getByText("added 1 bar of A")).toHaveAttribute("data-action", "add");
    expect(rows[3]).toHaveAttribute("data-flagged", "true");
    expect(rows[3]).toHaveTextContent("too close to halfway");
    expect(screen.getByText(/Undo\s+last fix, here or on the rhythm card/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(fetchMock.mock.calls.some((c) => c[0] === "/api/songs/s/structure/f1/accept" && c[1]?.method === "POST")).toBe(true);
  });

  it("discards a result", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/songs/s/structure/f1" && init?.method === "DELETE") return { ok: true, status: 204, json: async () => null };
      return json(200, { synced: true, running: null, pending, versions: 0 });
    });
    const user = userEvent.setup();
    render(<StructureFitPanel slug="s" />);
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    expect(await screen.findByRole("button", { name: "Fit structure to recording" })).toBeInTheDocument();
  });

  it("explains when Auto-sync is needed first", async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") return json(400, { error: "Run Auto-sync first, so the app knows where each line starts in the record.", code: "needs_sync" });
      return json(200, { synced: true, running: null, pending: null, versions: 0 });
    });
    const user = userEvent.setup();
    render(<StructureFitPanel slug="s" />);
    await user.click(await screen.findByRole("button", { name: "Fit structure to recording" }));
    expect(await screen.findByText("Run Auto-sync first, so the app knows where each line starts in the record.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("undoes the last fix", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/songs/s/versions") return json(200, { restored: { name: "v.json", createdAt: "2026-01-01T00:00:00.000Z" } });
      return json(200, { synced: true, running: null, pending: null, versions: 1 });
    });
    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(<StructureFitPanel slug="s" onSaved={onSaved} />);
    await user.click(await screen.findByRole("button", { name: "Undo last fix" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("words the playback totals", () => {
    expect(timingText({ cutSec: 6.01, holdSec: 12.4, cutSegments: 1, holdSegments: 1 })).toBe("cuts 6.0 s, holds 12 s");
  });
});
