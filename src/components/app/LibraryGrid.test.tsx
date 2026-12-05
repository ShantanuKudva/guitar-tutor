import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render as rtlRender, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { seedSong } from "@/lib/music/fixtures";
import type { Song } from "@/lib/song/schema";
import type { SongEntry } from "@/lib/song/store";
import { LibraryGrid } from "./LibraryGrid";

const wonderwall: Song = {
  ...seedSong,
  meta: {
    ...seedSong.meta,
    title: "Wonderwall",
    artist: "Oasis",
    categories: ["strumming"],
    difficulty: 2,
    capo: 2,
    key: "F♯m",
    bpm: 87,
    importedAt: "2020-01-01T00:00:00.000Z",
  },
};

const entries: SongEntry[] = [
  { slug: "capo-study-no-1", song: seedSong },
  { slug: "wonderwall-oasis", song: wonderwall },
  { slug: "broken-song", error: "meta.bpm: expected number" },
];

// The broken card's "Import again" opens ImportDialog, which needs a query client.
const render = (ui: ReactElement) =>
  rtlRender(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

const NOW = Date.parse("2026-12-05T12:00:00.000Z");

function songTitles() {
  const list = screen.queryByRole("list", { name: "Songs" });
  if (!list) return [];
  return within(list)
    .queryAllByRole("heading", { level: 3 })
    .map((h) => h.textContent);
}

describe("LibraryGrid", () => {
  afterEach(cleanup);

  it("shows every song, the broken card and the card details", () => {
    render(<LibraryGrid entries={entries} now={NOW} />);
    expect(songTitles()).toEqual([
      "Capo Study No. 1",
      "Wonderwall",
      "Broken Song",
    ]);
    expect(screen.getByText("capo 1 · B♭m · 76 bpm")).toBeInTheDocument();
    expect(screen.queryByText("meta.bpm: expected number")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import again" })).toBeInTheDocument();
    // Seed was imported within the last day; Wonderwall wasn't.
    expect(screen.getAllByText("New")).toHaveLength(1);
  });

  it("filters by search text over title, artist and category", async () => {
    const user = userEvent.setup();
    render(<LibraryGrid entries={entries} now={NOW} />);
    const search = screen.getByRole("searchbox", { name: "Search songs" });

    await user.type(search, "oasis");
    expect(songTitles()).toEqual(["Wonderwall"]);

    await user.clear(search);
    await user.type(search, "arpeggio");
    expect(songTitles()).toEqual(["Capo Study No. 1"]);

    await user.clear(search);
    await user.type(search, "nothing like this");
    expect(songTitles()).toEqual([]);
    expect(screen.getByText("No songs match")).toBeInTheDocument();
  });

  it("filters by category and only offers categories in use", async () => {
    const user = userEvent.setup();
    render(<LibraryGrid entries={entries} now={NOW} />);
    const group = screen.getByRole("toolbar", { name: "Categories" });
    const offered = within(group)
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(offered).toEqual(
      expect.arrayContaining(["Fingerpicking", "Strumming", "Arpeggios"]),
    );
    expect(offered).not.toContain("Percussive");

    await user.click(within(group).getByRole("button", { name: "Strumming" }));
    expect(songTitles()).toEqual(["Wonderwall"]);

    await user.click(
      within(group).getByRole("button", { name: "Fingerpicking" }),
    );
    expect(songTitles()).toEqual(["Capo Study No. 1", "Wonderwall"]);
  });

  it("shows the coming-later empty state on the Electric tab", async () => {
    const user = userEvent.setup();
    render(<LibraryGrid entries={entries} now={NOW} />);
    await user.click(screen.getByRole("tab", { name: /Electric/ }));
    expect(
      screen.getByText("Electric guitar is coming later"),
    ).toBeInTheDocument();
    expect(songTitles()).toEqual([]);
  });
});
