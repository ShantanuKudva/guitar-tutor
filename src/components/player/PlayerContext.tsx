"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { Song } from "@/lib/song/schema";
import type { PlayerEngine } from "@/lib/audio/engine";
import { usePlayer, type PlayerState } from "./usePlayer";

const PlayerContext = createContext<PlayerState | null>(null);

/**
 * Holds one player for a song. The song page wraps both the Play tab and the tutor sheet in it, so the
 * tutor's "Set tempo" card drives the same transport the Play view shows.
 * `engine` is for tests; the browser gets a real AudioEngine.
 */
export function PlayerProvider({
  song,
  children,
  engine,
}: {
  song: Song;
  children: ReactNode;
  engine?: PlayerEngine;
}) {
  const player = usePlayer(song, { engine });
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
