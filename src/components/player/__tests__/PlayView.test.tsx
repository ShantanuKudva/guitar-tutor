import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach as afterEachCleanup, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/dynamic", () => ({ default: () => () => <div data-testid="fretboard" /> }));
vi.mock("react-guitar", () => ({ default: () => null }));

import type { SongSync } from "@/lib/music/sync";
import { PlayerProvider, usePlayerControls } from "../PlayerContext";
import { PlayView } from "../PlayView";
import { FakeEngine, installDomPolyfills, seed } from "./helpers";

beforeAll(installDomPolyfills);

const renderView = (extra?: React.ReactNode) =>
  render(
    <PlayerProvider song={seed} engine={new FakeEngine()}>
      <PlayView />
      {extra}
    </PlayerProvider>,
  );

describe("PlayView", () => {
  it("0.5× sets the tempo to half the song bpm and offers Back to", () => {
    renderView();
    expect(screen.getByTestId("bpm")).toHaveTextContent("76 bpm");
    expect(screen.queryByText(/Back to 76/)).toBeNull();
    fireEvent.click(screen.getByText("0.5×"));
    expect(screen.getByTestId("bpm")).toHaveTextContent("38 bpm");
    fireEvent.click(screen.getByText(/Back to 76/));
    expect(screen.getByTestId("bpm")).toHaveTextContent("76 bpm");
    expect(screen.queryByText(/Back to 76/)).toBeNull();
  });

  it("shows the fret readout with the capo, the dynamic and chord-only lyric lines", () => {
    renderView();
    // first event: open A string, capo 1
    expect(screen.getByTestId("fret-label")).toHaveTextContent("A string · open (capo 1)");
    expect(screen.getByTestId("position")).toHaveTextContent("Intro · bar 1mp");
    expect(screen.getAllByRole("button", { name: /Am/ }).length).toBeGreaterThan(0);
    fireEvent.keyDown(document.body, { key: "ArrowRight", code: "ArrowRight" });
    expect(screen.getByTestId("fret-label")).toHaveTextContent("G string · fret 3 (tab 2)");
  });

  it("lets other parts of the page set the tempo through usePlayerControls", () => {
    function TempoCard() {
      const { setBpm, songBpm } = usePlayerControls();
      return <button onClick={() => setBpm(songBpm - 16)}>Set tempo</button>;
    }
    renderView(<TempoCard />);
    fireEvent.click(screen.getByText("Set tempo"));
    expect(screen.getByTestId("bpm")).toHaveTextContent("60 bpm");
  });
});
afterEachCleanup(cleanup);

describe("PlayView sync to recording", () => {
  const sync: SongSync = {
    version: 1,
    createdAt: "2026-12-05T00:00:00.000Z",
    lines: [
      { section: 0, line: 0, start: 4 },
      { section: 1, line: 0, start: 20 },
    ],
  };

  it("shows the synced bar with Follow recording timing on, and Clear sync removes it", () => {
    render(
      <PlayerProvider song={seed} engine={new FakeEngine()} initialSync={sync}>
        <PlayView />
      </PlayerProvider>,
    );
    expect(screen.getByTestId("sync-bar")).toHaveTextContent("Synced to recording");
    expect(screen.getByTestId("sync-bar")).toHaveTextContent("lead-in 4.0 s");
    expect(screen.getByRole("switch", { name: /Follow recording timing/ })).toBeChecked();
    fireEvent.click(screen.getByRole("switch", { name: /Follow recording timing/ }));
    expect(screen.getByRole("switch", { name: /Follow recording timing/ })).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Clear sync" }));
    expect(screen.queryByTestId("sync-bar")).toBeNull();
  });

  it("highlights the line being sung (from `sung`) when following a sync, else the bar's line", () => {
    /** "section:line" of the lyric sheet's current line. */
    const current = () => {
      const el = document.querySelector("[data-current]");
      const sec = el?.closest("section");
      if (!el || !sec) return null;
      // the lyric sheet's sections: the ones whose children are line rows
      const si = [...document.querySelectorAll("section")].filter((s) => s.querySelector(":scope > [role=button]")).indexOf(sec);
      const li = [...sec.querySelectorAll(":scope > [role=button]")].indexOf(el);
      return `${si}:${li}`;
    };
    const view = (lines: SongSync["lines"]) =>
      render(
        <PlayerProvider song={seed} engine={new FakeEngine()} initialSync={{ ...sync, lines }}>
          <PlayView />
        </PlayerProvider>,
      );
    // at the top (record time 4 s) the bar is the intro's
    const plain = view(sync.lines);
    expect(current()).toBe("0:0");
    plain.unmount();
    // Verse line 1's singer comes in at 3 s, before the intro's first note: it is already the line being sung
    view([sync.lines[0], { ...sync.lines[1], sung: 3 }]);
    expect(current()).toBe("1:0");
    // Follow recording timing off: back to the bar-based line
    fireEvent.click(screen.getByRole("switch", { name: /Follow recording timing/ }));
    expect(current()).toBe("0:0");
  });

  it("has no sync bar or auto-sync button without a sync and a slug", () => {
    renderView();
    expect(screen.queryByTestId("sync-bar")).toBeNull();
    expect(screen.queryByRole("button", { name: /Auto-sync from YouTube/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Sync to recording/ })).toBeNull();
  });
});
