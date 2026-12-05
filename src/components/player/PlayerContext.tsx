"use client";

import { createContext, useCallback, useContext, type ReactNode } from "react";
import type { Song } from "@/lib/song/schema";
import type { PlayerEngine } from "@/lib/audio/engine";
import type { SongSync } from "@/lib/music/sync";
import { fetchJson } from "@/lib/http";
import { usePlayer, type PlayerState } from "./usePlayer";

const PlayerContext = createContext<PlayerState | null>(null);

/**
 * Holds one player for a song. The song page wraps both the Play tab and the tutor sheet in it, so the
 * tutor's "Set tempo" card drives the same transport the Play view shows.
 * `engine` is for tests; the browser gets a real AudioEngine. With a `slug`, a sync made in the
 * Play view is saved to /api/songs/<slug>/sync; `initialSync` is the sync.json loaded on the server.
 */
export function PlayerProvider({
  song,
  children,
  engine,
  slug,
  initialSync,
}: {
  song: Song;
  children: ReactNode;
  engine?: PlayerEngine;
  slug?: string;
  initialSync?: SongSync | null;
}) {
  const persistSync = useCallback(
    async (sync: SongSync | null) => {
      if (!slug) return;
      const url = `/api/songs/${encodeURIComponent(slug)}/sync`;
      if (sync) await fetchJson(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(sync) });
      else await fetchJson(url, { method: "DELETE" });
    },
    [slug],
  );
  const player = usePlayer(song, { engine, initialSync, persistSync });
  return <PlayerContext.Provider value={player}>{children}</PlayerContext.Provider>;
}

/** Full player state (the Play view uses this). */
export function usePlayerContext(): PlayerState {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error("usePlayerContext must be used inside <PlayerProvider>");
  return ctx;
}

export type PlayerControls = Pick<PlayerState, "setBpm" | "play" | "pause" | "toggle" | "bpm" | "songBpm" | "playing">;

/** Transport controls for other parts of the song page (e.g. the tutor's tempo card). */
export function usePlayerControls(): PlayerControls {
  const { setBpm, play, pause, toggle, bpm, songBpm, playing } = usePlayerContext();
  return { setBpm, play, pause, toggle, bpm, songBpm, playing };
}
