import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  render as rtlRender,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedSong } from "@/lib/music/fixtures";
import type { Song } from "@/lib/song/schema";
import type { SongEntry } from "@/lib/song/store";
import { LibraryGrid, UNDO_MS } from "./LibraryGrid";
import { SongHeader } from "./SongHeader";

const refresh = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));

const hwy: Song = {
  ...seedSong,
  meta: {
    ...seedSong.meta,
    title: "Here Without You",
    artist: "3 Doors Down",
    importedAt: "2020-01-01T00:00:00.000Z",
  },
};
const entries: SongEntry[] = [
  { slug: "capo-study-no-1", song: seedSong },
  { slug: "here-without-you-3-doors-down", song: hwy },
  {
    slug: "broken-song",
    error: "bad",
    hint: { title: "Hotel California", artist: "Eagles" },
  },
];
const NOW = Date.parse("2026-12-05T12:00:00.000Z");
const TRASH_ID = "here-without-you-3-doors-down__2026-12-06T10-00-00-000Z";

const render = (ui: ReactElement) =>
  rtlRender(
    <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>,
  );

function cardTitles() {
  // hidden: an open dialog marks the page behind it aria-hidden.
  return within(screen.getByRole("list", { name: "Songs", hidden: true }))
    .getAllByRole("heading", { level: 3, hidden: true })
    .map((h) => h.textContent);
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "DELETE") return json({ trashId: TRASH_ID });
    if (String(url).endsWith("/restore"))
      return json({ slug: "here-without-you-3-doors-down" });
    return json({ error: "nope", code: "not_found" }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  refresh.mockReset();
  push.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function deleteHwy(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    screen.getByRole("button", { name: "More actions for Here Without You" }),
  );
  await user.click(
    await screen.findByRole("menuitem", { name: "Delete from library" }),
  );
  const dialog = await screen.findByRole("alertdialog");
  expect(
    within(dialog).getByRole("heading", { name: "Delete Here Without You?" }),
  ).toBeInTheDocument();
  expect(dialog).toHaveTextContent(
    "It moves to the trash. You can undo this right after.",
  );
  return dialog;
}

describe("Delete from library", () => {
  it("gives every card, including the featured and broken ones, a labelled menu button", () => {
    render(<LibraryGrid entries={entries} now={NOW} />);
    // The featured card is the newest (the seed song); the broken card uses the title it could read.
    for (const name of [
      "Capo Study No. 1",
      "Here Without You",
      "Hotel California · Eagles",
    ])
      expect(
        screen.getByRole("button", { name: `More actions for ${name}` }),
      ).toHaveAttribute("aria-haspopup", "menu");
    // The button is not inside the card link.
    for (const link of within(
      screen.getByRole("list", { name: "Songs" }),
    ).getAllByRole("link"))
      expect(link.querySelector("button")).toBeNull();
  });

  it("Cancel keeps the song and sends nothing", async () => {
    const user = userEvent.setup();
    render(<LibraryGrid entries={entries} now={NOW} />);
    const dialog = await deleteHwy(user);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(cardTitles()).toContain("Here Without You");
  });

  it("menu → confirm → DELETE → card removed → Undo restores it", async () => {
    const user = userEvent.setup();
    render(<LibraryGrid entries={entries} now={NOW} />);
    const dialog = await deleteHwy(user);
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/songs/here-without-you-3-doors-down",
      { method: "DELETE" },
    );
    expect(cardTitles()).not.toContain("Here Without You");
    expect(screen.getByText("2 songs")).toBeInTheDocument();
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Deleted Here Without You.");
    const undo = within(status).getByRole("button", { name: "Undo" });
    await waitFor(() => expect(undo).toHaveFocus());
    expect(refresh).toHaveBeenCalled();

    await user.click(undo);
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/songs/trash/${TRASH_ID}/restore`,
      { method: "POST" },
    );
    await waitFor(() => expect(cardTitles()).toContain("Here Without You"));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("drops the Undo offer after 10 seconds", async () => {
    render(
      <LibraryGrid
        entries={entries}
        now={NOW}
        deleted={{ trashId: TRASH_ID, title: "Here Without You" }}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Deleted Here Without You.",
    );
    vi.useFakeTimers();
    // The timer started on mount with real timers; re-render under fake ones to check the length.
    cleanup();
    render(
      <LibraryGrid
        entries={entries}
        now={NOW}
        deleted={{ trashId: TRASH_ID, title: "Here Without You" }}
      />,
    );
    act(() => vi.advanceTimersByTime(UNDO_MS - 100));
    expect(screen.getByRole("status")).toHaveTextContent("Undo");
    act(() => vi.advanceTimersByTime(200));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("shows the friendly message when Undo can't bring the song back", async () => {
    fetchMock.mockImplementation(async () =>
      json(
        {
          error:
            "A song with the same name is already in your library, so this one can't come back.",
          code: "conflict",
        },
        409,
      ),
    );
    const user = userEvent.setup();
    render(
      <LibraryGrid
        entries={entries}
        now={NOW}
        deleted={{ trashId: TRASH_ID, title: "Here Without You" }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(
      await screen.findByText(/already in your library/),
    ).toBeInTheDocument();
  });

  it("keeps the dialog open with the reason when the delete fails", async () => {
    fetchMock.mockImplementation(async () =>
      json({ error: "We couldn't find that song.", code: "not_found" }, 404),
    );
    const user = userEvent.setup();
    render(<LibraryGrid entries={entries} now={NOW} />);
    const dialog = await deleteHwy(user);
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "We couldn't find that song.",
    );
    expect(cardTitles()).toContain("Here Without You");
  });

  it("from the song page, goes to the Library with the deleted id", async () => {
    const user = userEvent.setup();
    render(<SongHeader slug="here-without-you-3-doors-down" song={hwy} />);
    const dialog = await deleteHwy(user);
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith(
        `/?deleted=${encodeURIComponent(TRASH_ID)}`,
      ),
    );
  });
});
