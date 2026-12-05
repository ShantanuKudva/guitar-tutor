import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedSong } from "@/lib/music/fixtures";
import type { Song } from "@/lib/song/schema";
import { ImportReview } from "./ImportReview";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh: vi.fn() }),
}));

const song: Song = {
  ...seedSong,
  meta: {
    ...seedSong.meta,
    bpm: 72,
    estimated: ["bpm"],
    source: "https://tabs.ultimate-guitar.com/tab/x",
  },
};

function wrap(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

const fetchMock = vi.fn();
/** Recording suggestions (GET /api/youtube/search); kept apart so fetchMock sees only the import calls. */
const searchMock = vi.fn();
const routedFetch = (url: RequestInfo | URL, init?: RequestInit) =>
  String(url).startsWith("/api/youtube/search") ? searchMock(url, init) : fetchMock(url, init);
const json = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body });

describe("ImportReview", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    searchMock.mockReset();
    searchMock.mockResolvedValue(json(200, { results: [] }));
    push.mockReset();
    vi.stubGlobal("fetch", routedFetch);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("flags estimated fields and shows what Claude found", () => {
    wrap(
      <ImportReview
        jobId="job1"
        draft={{
          song,
          lesson: "# Lesson",
          warnings: ["Tempo wasn't in the tab"],
        }}
      />,
    );
    const tempo = screen.getByText("Tempo").nextElementSibling as HTMLElement;
    expect(tempo).toHaveTextContent("72 bpm");
    expect(within(tempo).getByText("estimated")).toBeInTheDocument();
    expect(screen.getAllByText("estimated")).toHaveLength(1);
    expect(screen.getByText(/1st fret, sounds in B♭m/)).toBeInTheDocument();
    expect(screen.getByText(/from ultimate-guitar\.com/)).toBeInTheDocument();
    expect(screen.getByText("Tempo wasn't in the tab")).toBeInTheDocument();
  });

  it("saves with the edited categories and difficulty, then opens the song", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ slug: "capo-study" }),
    });
    const onSaved = vi.fn();
    const user = userEvent.setup();
    wrap(
      <ImportReview
        jobId="job1"
        draft={{ song, lesson: "", warnings: [] }}
        onSaved={onSaved}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Strumming" }));
    await user.click(screen.getByRole("button", { name: "Arpeggios" }));
    await user.click(screen.getByRole("radio", { name: "Difficulty 4" }));
    await user.click(screen.getByRole("button", { name: "Save to Library" }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/songs/capo-study"));
    expect(onSaved).toHaveBeenCalledWith("capo-study");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/import/job1/save");
    expect(init.method).toBe("POST");
    const body = JSON.parse(init.body);
    expect(body.song.meta.categories).toEqual(["fingerpicking", "strumming"]);
    expect(body.song.meta.difficulty).toBe(4);
    expect(body.song.riffs).toEqual(song.riffs);
  });

  it("shows the server's plain message when the save is rejected", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({
        error: "Some details in this song aren't right, so it couldn't be saved.",
        code: "invalid_input",
      }),
    });
    const user = userEvent.setup();
    wrap(
      <ImportReview jobId="job1" draft={{ song, lesson: "", warnings: [] }} />,
    );
    await user.click(screen.getByRole("button", { name: "Save to Library" }));
    expect(
      await screen.findByText("Some details in this song aren't right, so it couldn't be saved."),
    ).toBeInTheDocument();
    expect(screen.getByText("Couldn't save the song")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it("offers Retry when the server fails", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: "x", code: "server_error" }) });
    const user = userEvent.setup();
    wrap(<ImportReview jobId="job1" draft={{ song, lesson: "", warnings: [] }} />);
    await user.click(screen.getByRole("button", { name: "Save to Library" }));
    expect(await screen.findByText("Something went wrong on our side. Try again in a moment.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("discards with DELETE", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 204,
      json: async () => ({}),
    });
    const onDiscarded = vi.fn();
    const user = userEvent.setup();
    wrap(
      <ImportReview
        jobId="job1"
        draft={{ song, lesson: "", warnings: [] }}
        onDiscarded={onDiscarded}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(onDiscarded).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith("/api/import/job1", {
      method: "DELETE",
    });
  });
  describe("Recording for timing", () => {
    const results = [
      { id: "aaaaaaaaaaa", url: "https://www.youtube.com/watch?v=aaaaaaaaaaa", title: "Capo Study No. 1 (Official Audio)", channel: "Guitar Tutor - Topic", duration: 120, official: true },
      { id: "bbbbbbbbbbb", url: "https://www.youtube.com/watch?v=bbbbbbbbbbb", title: "Capo Study No. 1 cover", channel: "Someone", duration: 130, official: false },
    ];

    it("suggests recordings from the draft's title and artist, with the official one picked", async () => {
      searchMock.mockResolvedValue(json(200, { results }));
      wrap(<ImportReview jobId="job1" draft={{ song, lesson: "", warnings: [] }} />);
      const official = await screen.findByRole("radio", { name: /Official Audio/ });
      expect(official).toHaveAttribute("aria-checked", "true");
      expect(screen.getByRole("radio", { name: /cover/ })).toHaveAttribute("aria-checked", "false");
      const url = new URL(String(searchMock.mock.calls[0][0]), "http://x");
      expect(url.searchParams.get("title")).toBe(song.meta.title);
      expect(url.searchParams.get("artist")).toBe(song.meta.artist);
      expect(screen.getByText(/Guitar Tutor - Topic/)).toBeInTheDocument();
    });

    it("saves, starts Auto-sync with the picked video and opens the song with the panel", async () => {
      searchMock.mockResolvedValue(json(200, { results }));
      fetchMock.mockImplementation(async (url: string) =>
        url === "/api/import/job1/save" ? json(200, { slug: "capo-study" }) : json(200, { id: "sync1" }),
      );
      const user = userEvent.setup();
      wrap(<ImportReview jobId="job1" draft={{ song, lesson: "", warnings: [] }} />);
      await screen.findByRole("radio", { name: /Official Audio/ });
      await user.click(screen.getByRole("button", { name: "Save to Library" }));
      await waitFor(() => expect(push).toHaveBeenCalledWith("/songs/capo-study?autosync=sync1"));
      const [url, init] = fetchMock.mock.calls[1];
      expect(url).toBe("/api/songs/capo-study/autosync");
      expect(JSON.parse(init.body)).toEqual({ url: results[0].url });
    });

    it("Skip saves exactly as before, without starting Auto-sync", async () => {
      searchMock.mockResolvedValue(json(200, { results }));
      fetchMock.mockResolvedValue(json(200, { slug: "capo-study" }));
      const user = userEvent.setup();
      wrap(<ImportReview jobId="job1" draft={{ song, lesson: "", warnings: [] }} />);
      await screen.findByRole("radio", { name: /Official Audio/ });
      await user.click(screen.getByRole("button", { name: "Skip" }));
      await user.click(screen.getByRole("button", { name: "Save to Library" }));
      await waitFor(() => expect(push).toHaveBeenCalledWith("/songs/capo-study"));
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toBe("/api/import/job1/save");
    });
  });
});
