import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedSong } from "@/lib/music/fixtures";
import type { AutoSyncResult } from "@/lib/sync/jobs";
import { AutoSyncPanel, driftTone, formatDrift, formatSeconds, formatSnap } from "./AutoSyncPanel";

const json = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body });

const pending: AutoSyncResult = {
  id: "r1",
  slug: "capo",
  url: "https://www.youtube.com/watch?v=aaaaaaaaaaa",
  videoId: "aaaaaaaaaaa",
  title: "Synthetic record",
  createdAt: "2026-01-01T00:00:00.000Z",
  vocals: false,
  sync: { version: 1, createdAt: "2026-01-01T00:00:00.000Z", lines: [{ section: 0, line: 0, start: 1 }, { section: 0, line: 1, start: 5 }] },
  report: {
    tempo: 74,
    lineTempo: 74.2,
    songBpm: 72,
    duration: 200,
    lines: [
      { section: 0, line: 0, sectionName: "Verse", lyricPreview: "walking down the river", appStart: 0, recordStart: 1, drift: 1, confidence: 1, flagged: false, status: "matched", chordAnchored: true, snapMs: 120 },
      { section: 0, line: 1, sectionName: "Verse", lyricPreview: "counting every stone I", appStart: 4, recordStart: 5, drift: 1, confidence: 0.2, flagged: true, status: "interpolated", chordAnchored: false, snapMs: null },
    ],
    summary: { avgDrift: 1, maxDrift: 1, flagged: 1, sungLines: 2, matchedLines: 1, score: 60, text: "Record is 74 bpm, song is 72. Average drift 1.0 s. 1 line needs a check." },
  },
};

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const fetchMock = vi.fn();

describe("AutoSyncPanel", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("shows a result waiting for review and accepts it with the record's tempo", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/songs/capo/autosync") return json(200, { running: null, pending });
      if (url === "/api/songs/capo/autosync/r1/accept") return json(200, { sync: pending.sync, bpm: 74 });
      return json(200, { results: [] });
    });
    const onAccepted = vi.fn();
    const user = userEvent.setup();
    wrap(<AutoSyncPanel slug="capo" song={seedSong} onAccepted={onAccepted} />);
    expect(await screen.findByTestId("autosync-summary")).toHaveTextContent("Record is 74 bpm, song is 72. Average drift 1.0 s. 1 line needs a check.");
    const rows = screen.getAllByRole("row");
    expect(rows[2]).toHaveAttribute("data-flagged", "true");
    expect(rows[2]).toHaveTextContent("counting every stone I");
    expect(rows[2]).toHaveTextContent("0:04.0 → 0:05.0");
    expect(rows[1]).toHaveTextContent("+120 ms");
    expect(screen.getByTestId("autosync-no-vocals")).toBeInTheDocument();
    await user.click(screen.getByRole("switch", { name: "Use the record's tempo" }));
    await user.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(onAccepted).toHaveBeenCalledWith(pending.sync, 74));
    const call = fetchMock.mock.calls.find((c) => c[0] === "/api/songs/capo/autosync/r1/accept")!;
    expect(JSON.parse(call[1].body)).toEqual({ useRecordTempo: true });
    expect(await screen.findByRole("status")).toHaveTextContent("Saved. Playback now follows the record");
  });

  it("says plainly when the link isn't YouTube, without calling the server", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url === "/api/songs/capo/autosync" ? json(200, { running: null, pending: null }) : json(200, { results: [] }),
    );
    const user = userEvent.setup();
    wrap(<AutoSyncPanel slug="capo" song={seedSong} />);
    await user.type(screen.getByLabelText("YouTube link to the song"), "https://vimeo.com/1");
    await user.click(screen.getByRole("button", { name: "Analyse" }));
    expect(await screen.findByText(/isn't a YouTube link/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some((c) => c[1]?.method === "POST")).toBe(false);
  });

  it("formats times and drift", () => {
    expect(formatSeconds(83.25)).toBe("1:23.3");
    expect(formatDrift(1.84)).toBe("+1.8 s");
    expect(formatDrift(-0.3)).toBe("−0.3 s");
    expect(driftTone(0.2)).toBe("ok");
    expect(driftTone(-1.2)).toBe("near");
    expect(driftTone(3)).toBe("far");
    expect(formatSnap(120)).toBe("+120 ms");
    expect(formatSnap(-40)).toBe("−40 ms");
    expect(formatSnap(null)).toBe("");
  });
});
