import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach as afterEachCleanup, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/dynamic", () => ({ default: () => () => <div data-testid="fretboard" /> }));
vi.mock("react-guitar", () => ({ default: () => null }));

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
