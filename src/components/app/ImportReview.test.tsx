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

describe("ImportReview", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    push.mockReset();
    vi.stubGlobal("fetch", fetchMock);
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

  describe("notes for Claude", () => {
    const base = { song, lesson: "", warnings: [] };

    it("shows what changed because of the notes, with the notes text", () => {
      wrap(
        <ImportReview
          jobId="job1"
          draft={{
            ...base,
            notes: "Verse in triplets",
            notesApplied: ["Verse riff written as 8th-note triplets", "Bridge in 6/8"],
          }}
        />,
      );
      const box = screen.getByRole("region", { name: "Changed because of your notes" });
      expect(within(box).getByText("Verse riff written as 8th-note triplets")).toBeInTheDocument();
      expect(within(box).getByText("Bridge in 6/8")).toBeInTheDocument();
      expect(within(box).getByText("Verse in triplets")).toBeInTheDocument();
      expect(screen.queryByText("Claude didn't change anything from your notes")).not.toBeInTheDocument();
    });

    it("warns when notes were given but nothing was applied", () => {
      wrap(<ImportReview jobId="job1" draft={{ ...base, notes: "Swing feel", notesApplied: [] }} />);
      expect(screen.getByText("Claude didn't change anything from your notes")).toBeInTheDocument();
      expect(screen.getByText("Swing feel")).toBeInTheDocument();
    });

    it("says notes were ignored for score files", () => {
      wrap(<ImportReview jobId="job1" draft={{ ...base, notes: "Swing feel", notesIgnored: true }} />);
      expect(screen.getByText(/Your notes weren't used/)).toBeInTheDocument();
      expect(screen.queryByText("Claude didn't change anything from your notes")).not.toBeInTheDocument();
    });

    it("shows nothing about notes when there were none", () => {
      wrap(<ImportReview jobId="job1" draft={base} />);
      expect(screen.queryByText(/your notes/i)).not.toBeInTheDocument();
    });
  });
});
