import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { BrokenSongCard } from "./SongCard";

const wrap = (ui: React.ReactElement) =>
  render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

describe("BrokenSongCard", () => {
  afterEach(cleanup);

  it("says the song couldn't be opened, in plain words", () => {
    wrap(<BrokenSongCard slug="here-without-you-3-doors-down" />);
    const card = screen.getByRole("group");
    expect(card).toHaveTextContent("Here Without You 3 Doors Down");
    expect(card).toHaveTextContent("This song couldn't be opened.");
    expect(card).toHaveTextContent("Import it again from the same link to fix it.");
    expect(card.textContent).not.toMatch(/schema|song\.json|json|error/i);
    expect(card.querySelector("pre")).toBeNull();
    expect(screen.getByRole("button", { name: "Import again" })).toBeInTheDocument();
  });

  it("uses the title and artist that could still be read", () => {
    wrap(<BrokenSongCard slug="here-without-you-3-doors-down" hint={{ title: "Here Without You", artist: "3 Doors Down" }} />);
    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent("Here Without You · 3 Doors Down");
  });

  it("opens the import dialog with the original link filled in", async () => {
    const user = userEvent.setup();
    const link = "https://tabs.ultimate-guitar.com/tab/3-doors-down/here-without-you-chords-1";
    wrap(<BrokenSongCard slug="here-without-you-3-doors-down" hint={{ source: link }} />);
    await user.click(screen.getByRole("button", { name: "Import again" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText("Tab page link")).toHaveValue(link);
  });
});
