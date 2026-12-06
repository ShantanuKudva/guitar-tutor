import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  render as rtlRender,
  screen,
  within,
} from "@testing-library/react";
import type { ReactElement } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seedSong } from "@/lib/music/fixtures";
import type { Song } from "@/lib/song/schema";
import type { SongEntry } from "@/lib/song/store";
import { LibraryGrid } from "./LibraryGrid";

const refresh = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));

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
  rtlRender(
    <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>,
  );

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
    // Wonderwall is a regular card with the one-line summary.
    expect(screen.getByText("capo 2 · F♯m · 87 bpm")).toBeInTheDocument();
    expect(
      screen.queryByText("meta.bpm: expected number"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Import again" }),
    ).toBeInTheDocument();
    // Seed was imported within the last day; Wonderwall wasn't.
    expect(screen.getAllByText("New")).toHaveLength(1);
  });

  it("filters by search text over title, artist and category", async () => {
    const user = userEvent.setup();
    render(<LibraryGrid entries={entries} now={NOW} />);
    const search = screen.getByRole("searchbox", { name: "Filter your songs" });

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
  it("puts the newest song in a wide featured card and the rest in the grid", () => {
    // Newest entry last in library order: it still leads the grid.
    render(
      <LibraryGrid entries={[entries[1], entries[2], entries[0]]} now={NOW} />,
    );
    expect(songTitles()).toEqual([
      "Capo Study No. 1",
      "Wonderwall",
      "Broken Song",
    ]);
    const items = within(
      screen.getByRole("list", { name: "Songs" }),
    ).getAllByRole("listitem");
    const [featured, ...rest] = items;
    expect(featured).toHaveAttribute("data-featured");
    expect(featured).toHaveClass(
      "col-span-12",
      "min-[700px]:col-span-12",
      "min-[1100px]:col-span-8",
    );
    expect(
      within(featured).getByText("Newest in your library"),
    ).toBeInTheDocument();
    // Key, capo, tempo and the import date are spelled out.
    expect(within(featured).getByText("B♭m")).toBeInTheDocument();
    expect(within(featured).getByText("1st fret")).toBeInTheDocument();
    expect(within(featured).getByText("76 bpm")).toBeInTheDocument();
    expect(within(featured).getByText("5 Dec 2026")).toBeInTheDocument();
    expect(
      within(featured).getByRole("img", { name: "Difficulty 2 of 5" }),
    ).toBeInTheDocument();
    expect(within(featured).getByRole("link")).toHaveAttribute(
      "href",
      "/songs/capo-study-no-1",
    );
    for (const item of rest) {
      expect(item).toHaveClass(
        "col-span-12",
        "min-[700px]:col-span-6",
        "min-[1100px]:col-span-4",
      );
      expect(item).not.toHaveAttribute("data-featured");
    }
  });

  it("drops the featured card while filtering", async () => {
    const user = userEvent.setup();
    render(<LibraryGrid entries={entries} now={NOW} />);
    expect(screen.getByText("3 songs")).toBeInTheDocument();
    await user.type(
      screen.getByRole("searchbox", { name: "Filter your songs" }),
      "study",
    );
    expect(songTitles()).toEqual(["Capo Study No. 1"]);
    expect(
      screen.queryByText("Newest in your library"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("1 of 3 songs")).toBeInTheDocument();
    expect(screen.getByRole("listitem")).toHaveClass("min-[1100px]:col-span-4");
  });

  it("keeps card content inside its cell: no fixed widths, min-w-0 throughout", () => {
    const { container } = render(<LibraryGrid entries={entries} now={NOW} />);
    const list = screen.getByRole("list", { name: "Songs" });
    expect(list).toHaveClass("grid", "grid-cols-12");
    for (const item of within(list).getAllByRole("listitem")) {
      expect(item).toHaveClass("min-w-0");
      const card = item.firstElementChild as HTMLElement;
      expect(card).toHaveClass("min-w-0", "h-full");
      // Titles wrap and clamp instead of pushing the card wider.
      expect(within(item).getByRole("heading", { level: 3 })).toHaveClass(
        "line-clamp-2",
      );
    }
    // Text columns next to badges and bars can shrink.
    for (const h of within(list).getAllByRole("heading", { level: 3 }))
      expect(h.parentElement?.className).toMatch(/\bmin-w-0\b/);
    // Nothing in the grid sets a fixed pixel width.
    const fixed = [...list.querySelectorAll("*")].filter((el) =>
      /(^|\s)(min-)?w-\[\d+px\]/.test(el.getAttribute("class") ?? ""),
    );
    expect(fixed).toEqual([]);
    expect(container.querySelector("[class*='minmax(260px']")).toBeNull();
  });

  it("shows the empty state inside the grid when there are no songs", () => {
    render(<LibraryGrid entries={[]} now={NOW} />);
    expect(screen.getByText("No songs yet")).toBeInTheDocument();
    expect(
      screen.queryByRole("list", { name: "Songs" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("No songs yet").closest(".col-span-12"),
    ).not.toBeNull();
  });

  it("offers to clear filters when nothing matches", async () => {
    const user = userEvent.setup();
    render(<LibraryGrid entries={entries} now={NOW} />);
    const search = screen.getByRole("searchbox", { name: "Filter your songs" });
    await user.type(search, "zzz");
    expect(
      screen.getByText("No songs match").closest(".col-span-12"),
    ).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(search).toHaveValue("");
    expect(songTitles()).toHaveLength(3);
  });
});
