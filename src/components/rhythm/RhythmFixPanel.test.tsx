import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeSong } from "@/lib/rhythm/__fixtures__/song";
import type { RhythmResult } from "@/lib/rhythm/jobs";
import { flagText, RhythmFixPanel } from "./RhythmFixPanel";

const json = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body });

const pending: RhythmResult = {
  id: "r1",
  slug: "s",
  videoId: "aaaaaaaaaaa",
  createdAt: "2026-01-01T00:00:00.000Z",
  song: makeSong([[0, 4], [0, 4]]),
  base: "x",
  stem: "guitar",
  report: {
    riffs: [
      {
        id: "r",
        name: "Riff",
        bars: [
          { bar: 0, chord: "A", before: [1, 4, 8, 12], after: [0, 4, 8, 12], confidence: 0.9, changed: true, flagged: false },
          { bar: 1, chord: "B", before: [0, 4], after: [0, 4], confidence: 0.3, changed: false, flagged: true, reason: "few_notes" },
        ],
      },
    ],
    summary: { bars: 2, changed: 1, flagged: 1, riffsChanged: 1, text: "Moved notes in 1 of 2 bars, across 1 riff. 1 bar was left as written. Check it by ear." },
  },
};

const fetchMock = vi.fn();

describe("RhythmFixPanel", () => {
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
    const { container } = render(<RhythmFixPanel slug="s" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("shows a result waiting for review, bar by bar, and accepts it", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/songs/s/rhythm") return json(200, { synced: true, running: null, pending, versions: 0 });
      if (url === "/api/songs/s/rhythm/r1/accept") return json(200, { saved: true, backup: "b.json" });
      return json(404, {});
    });
    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(<RhythmFixPanel slug="s" onSaved={onSaved} />);
    expect(await screen.findByTestId("rhythm-summary")).toHaveTextContent("Moved notes in 1 of 2 bars");
    const bars = screen.getAllByRole("listitem");
    expect(bars[0]).toHaveAttribute("data-changed", "true");
    expect(bars[0]).toHaveTextContent("Bar 1 · A");
    expect(screen.getAllByRole("img", { name: "Now: steps 1, 4, 8, 12" })).toHaveLength(1);
    expect(screen.getAllByRole("img", { name: "Record: steps 0, 4, 8, 12" })).toHaveLength(1);
    expect(bars[1]).toHaveAttribute("data-flagged", "true");
    expect(bars[1]).toHaveTextContent("Only 30% of the notes were heard. Left as written.");
    await user.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(fetchMock.mock.calls.some((c) => c[0] === "/api/songs/s/rhythm/r1/accept" && c[1]?.method === "POST")).toBe(true);
  });

  it("explains when Auto-sync is needed first", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") return json(400, { error: "Run Auto-sync first, so the app knows where each bar is in the record.", code: "needs_sync" });
      return json(200, { synced: true, running: null, pending: null, versions: 0 });
    });
    const user = userEvent.setup();
    render(<RhythmFixPanel slug="s" />);
    await user.click(await screen.findByRole("button", { name: "Fix rhythm from recording" }));
    expect(await screen.findByText("Run Auto-sync first, so the app knows where each bar is in the record.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("undoes the last fix", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/songs/s/versions") return json(200, { restored: { name: "v.json", createdAt: "2026-01-01T00:00:00.000Z" } });
      return json(200, { synced: true, running: null, pending: null, versions: 1 });
    });
    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(<RhythmFixPanel slug="s" onSaved={onSaved} />);
    await user.click(await screen.findByRole("button", { name: "Undo last fix" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("words each reason a bar was left alone", () => {
    const b = pending.report.riffs[0].bars[1];
    expect(flagText({ ...b, reason: "not_in_record" })).toBe("This bar wasn't found in the record. Left as written.");
    expect(flagText({ ...b, reason: "no_room" })).toMatch(/two notes on one string side by side/);
  });
});
