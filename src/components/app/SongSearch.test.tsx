import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedSong } from "@/lib/music/fixtures";
import type { SearchResults, SearchVersion } from "@/lib/search/types";
import { linkKey, SongSearch, type LibraryRef } from "./SongSearch";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

class MockEventSource {
  static instances: MockEventSource[] = [];
  onmessage: ((e: MessageEvent<string>) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    MockEventSource.instances.push(this);
  }
  close() {}
  emit(data: unknown) {
    act(() =>
      this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent<string>),
    );
  }
}

const UG = "https://tabs.ultimate-guitar.com/tab/the-made-up-band";
const ver = (
  o: Partial<SearchVersion> & Pick<SearchVersion, "id" | "kind">,
): SearchVersion => ({
  url: `${UG}/paper-lanterns-${o.kind}-${o.id}`,
  version: 1,
  rating: 4.5,
  votes: 100,
  paywalled: false,
  ...o,
});

const results: SearchResults = {
  query: "paper lanterns",
  total: 6,
  pages: 1,
  songs: [
    {
      key: "the made-up band::paper lanterns",
      title: "Paper Lanterns",
      artist: "The Made-Up Band",
      slug: "paper-lanterns-the-made-up-band",
      versions: [
        ver({
          id: "103",
          kind: "tab",
          version: 2,
          rating: 4.9,
          votes: 1204,
          capo: 2,
          key: "G",
          hasLyrics: true,
        }),
        ver({ id: "102", kind: "tab", tuning: "D A D G B E" }),
        ver({ id: "101", kind: "chords", hasLyrics: true }),
        ver({ id: "104", kind: "guitar-pro", paywalled: true }),
        ver({ id: "105", kind: "official", paywalled: true }),
      ],
    },
    {
      key: "imaginary duo::paper lanterns",
      title: "Paper Lanterns",
      artist: "Imaginary Duo",
      slug: "paper-lanterns-imaginary-duo",
      versions: [ver({ id: "201", kind: "chords", rating: 0, votes: 0 })],
    },
  ],
};

const library: LibraryRef[] = [
  { slug: "capo-study-no-1", source: "seed" },
  // Imported from version 102's link (with a tracking query on it).
  {
    slug: "paper-lanterns-the-made-up-band-2",
    source: `${UG}/paper-lanterns-tab-102?utm=x`,
  },
  { slug: "paper-lanterns-imaginary-duo" },
];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const fetchMock = vi.fn();

function renderSearch() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <SongSearch library={library} />
    </QueryClientProvider>,
  );
}

const searchCalls = () =>
  fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/search"));

describe("SongSearch", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    MockEventSource.instances = [];
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("EventSource", MockEventSource);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("waits for typing to stop, then searches once with the final text", async () => {
    fetchMock.mockResolvedValue(json(results));
    const user = userEvent.setup();
    renderSearch();
    await user.type(
      screen.getByRole("searchbox", { name: "Find a new song" }),
      "paper lanterns",
    );
    expect(searchCalls()).toHaveLength(0);
    await waitFor(() => expect(searchCalls()).toHaveLength(1));
    expect(searchCalls()[0][0]).toBe("/api/search?q=paper%20lanterns");
    await screen.findByRole("list", { name: "Search results" });
    expect(searchCalls()).toHaveLength(1);
  });

  it("doesn't search for a single letter", async () => {
    const user = userEvent.setup();
    renderSearch();
    await user.type(
      screen.getByRole("searchbox", { name: "Find a new song" }),
      "p",
    );
    await new Promise((r) => setTimeout(r, 500));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("groups versions by song with their details, In library and paywalled states", async () => {
    fetchMock.mockResolvedValue(json(results));
    const user = userEvent.setup();
    renderSearch();
    await user.type(
      screen.getByRole("searchbox", { name: "Find a new song" }),
      "paper lanterns",
    );
    const list = await screen.findByRole("list", { name: "Search results" });

    const band = within(list).getByRole("article", {
      name: "Paper Lanterns · The Made-Up Band",
    });
    const duo = within(list).getByRole("article", {
      name: "Paper Lanterns · Imaginary Duo",
    });
    expect(
      screen.getByText("From Ultimate Guitar · 2 songs"),
    ).toBeInTheDocument();

    const rows = within(band).getAllByRole("listitem");
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual([
      "Tab ver 2",
      "Tab ver 1",
      "Chords ver 1",
      "Guitar Pro ver 1",
      "Official Pro",
    ]);

    // Best version: rating, votes, key, capo, lyrics and the filled Add button.
    const best = rows[0];
    expect(
      within(best).getByLabelText("Rated 4.9 out of 5 from 1,204 votes"),
    ).toBeInTheDocument();
    expect(within(best).getByText("key G")).toBeInTheDocument();
    expect(within(best).getByText("capo 2")).toBeInTheDocument();
    expect(within(best).getByText("Has lyrics")).toBeInTheDocument();
    expect(
      within(best).getByRole("button", { name: "Add Tab ver 2 to library" }),
    ).toBeEnabled();

    // Imported from this exact link.
    expect(within(rows[1]).getByText("In library")).toBeInTheDocument();
    expect(within(rows[1]).getByText("D A D G B E")).toBeInTheDocument();
    expect(within(rows[1]).queryByRole("button")).not.toBeInTheDocument();

    // Paywalled: no Add button.
    for (const row of rows.slice(3)) {
      expect(
        within(row).getByText("Needs an Ultimate Guitar account"),
      ).toBeInTheDocument();
      expect(within(row).queryByRole("button")).not.toBeInTheDocument();
    }

    // Same slug as a saved song: the group says so, and versions can still be added.
    expect(within(duo).getAllByText("In library")).toHaveLength(1);
    expect(within(duo).getByText("Not rated yet")).toBeInTheDocument();
    expect(
      within(duo).getByRole("button", { name: "Add Chords ver 1 to library" }),
    ).toBeInTheDocument();
  });

  it("shows the no-results state", async () => {
    fetchMock.mockResolvedValue(
      json({ query: "zzqx", songs: [], total: 0, pages: 0 }),
    );
    const user = userEvent.setup();
    renderSearch();
    await user.type(
      screen.getByRole("searchbox", { name: "Find a new song" }),
      "zzqx",
    );
    expect(await screen.findByText("No songs found")).toBeInTheDocument();
  });

  it("explains when Ultimate Guitar can't be reached, and retries", async () => {
    fetchMock.mockResolvedValueOnce(
      json(
        { error: "Couldn't reach Ultimate Guitar.", code: "upstream_failed" },
        502,
      ),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = userEvent.setup();
    renderSearch();
    await user.type(
      screen.getByRole("searchbox", { name: "Find a new song" }),
      "paper lanterns",
    );
    expect(
      await screen.findByText("Couldn't reach Ultimate Guitar"),
    ).toBeInTheDocument();

    fetchMock.mockResolvedValueOnce(json(results));
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("list", { name: "Search results" }),
    ).toBeInTheDocument();
  });

  it("explains being offline", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = userEvent.setup();
    renderSearch();
    await user.type(
      screen.getByRole("searchbox", { name: "Find a new song" }),
      "paper lanterns",
    );
    expect(await screen.findByText("You're offline")).toBeInTheDocument();
  });

  it("Add to library starts the import with the version's link and shows progress, then the review", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith("/api/search")) return json(results);
      if (url === "/api/import" && init?.method === "POST")
        return json({ id: "job42" });
      return json({ error: "unexpected" }, 500);
    });
    const user = userEvent.setup();
    renderSearch();
    await user.type(
      screen.getByRole("searchbox", { name: "Find a new song" }),
      "paper lanterns",
    );
    await user.click(
      await screen.findByRole("button", { name: "Add Tab ver 2 to library" }),
    );

    const sheet = await screen.findByRole("dialog");
    expect(
      within(sheet).getByText("Adding Paper Lanterns"),
    ).toBeInTheDocument();
    expect(
      within(sheet).getByText(
        "The Made-Up Band · Tab · ver 2 · ultimate-guitar.com",
      ),
    ).toBeInTheDocument();

    // The sheet asks for notes first and doesn't start until you choose.
    expect(
      within(sheet).getByRole("textbox", { name: /Notes for Claude/ }),
    ).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([url]) => url === "/api/import"),
    ).toBe(false);
    await user.click(
      within(sheet).getByRole("button", { name: "Add without notes" }),
    );

    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));
    const importCall = fetchMock.mock.calls.find(
      ([url]) => url === "/api/import",
    )!;
    const form = importCall[1].body as FormData;
    expect(form.get("url")).toBe(`${UG}/paper-lanterns-tab-103`);
    expect(form.get("instrument")).toBe("acoustic");
    expect(form.get("notes")).toBeNull();

    const es = MockEventSource.instances[0];
    expect(es.url).toBe("/api/import/job42/events");
    expect(
      within(sheet).getByRole("list", { name: "Import steps" }),
    ).toBeInTheDocument();
    expect(
      within(sheet).getByRole("button", { name: "Cancel import" }),
    ).toBeInTheDocument();

    es.emit({
      type: "step",
      step: "read",
      status: "ok",
      label: "Read the tab",
      ms: 800,
    });
    expect(within(sheet).getByText("Read the tab")).toBeInTheDocument();

    es.emit({
      type: "draft",
      song: seedSong,
      lesson: "## Techniques",
      warnings: [],
    });
    expect(
      await within(sheet).findByText("Check what Claude found"),
    ).toBeInTheDocument();
  });
});

describe("SongSearch add flow with notes", () => {
  beforeEach(() => {
    MockEventSource.instances = [];
    vi.stubGlobal("EventSource", MockEventSource);
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("sends the typed notes with Add", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.startsWith("/api/search")) return json(results);
      if (url === "/api/import" && init?.method === "POST")
        return json({ id: "job43" });
      return json({ error: "unexpected" }, 500);
    });
    const user = userEvent.setup();
    renderSearch();
    await user.type(
      screen.getByRole("searchbox", { name: "Find a new song" }),
      "paper lanterns",
    );
    await user.click(
      await screen.findByRole("button", { name: "Add Tab ver 2 to library" }),
    );
    const sheet = await screen.findByRole("dialog");
    const box = within(sheet).getByRole("textbox", { name: /Notes for Claude/ });
    await user.type(box, "  The verse is in triplets  ");
    expect(within(sheet).getByText("28 / 2000")).toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: "Add" }));

    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));
    const form = fetchMock.mock.calls.find(([url]) => url === "/api/import")![1]
      .body as FormData;
    expect(form.get("notes")).toBe("The verse is in triplets");
  });
});

describe("linkKey", () => {
  it("ignores www, the query, the hash and a trailing slash", () => {
    expect(linkKey("https://www.Ultimate-Guitar.com/tab/a/b-1/?x=1#y")).toBe(
      "ultimate-guitar.com/tab/a/b-1",
    );
    expect(linkKey("not a link")).toBeNull();
  });
});
