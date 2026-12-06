"use client";

import { getVocalsOffsetMs } from "@/lib/audio/engine";

/*
 * The record's vocals (extracted by Auto-sync) played along with the app's guitar.
 * An HTMLAudioElement, not the Web Audio scheduler: it streams with Range requests and keeps pitch at
 * 0.25×–1× (preservesPitch). It follows the player through PlayerState.syncClock(): the recording time of
 * the current position. Vocals only play while following a sync; the Sound switch doesn't touch them.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { PlayerState } from "./usePlayer";

/** The parts of HTMLAudioElement the vocals use (tests pass a fake). */
export type VocalsAudio = {
  src: string;
  currentTime: number;
  playbackRate: number;
  preservesPitch: boolean;
  volume: number;
  readonly paused: boolean;
  play(): Promise<void>;
  pause(): void;
};

export type VocalsInfo = { vocals: boolean; duration?: number };

export type VocalsOptions = {
  slug?: string;
  /** Skip the GET /api/songs/[slug]/audio check (tests). */
  info?: VocalsInfo | null;
  createAudio?: (src: string) => VocalsAudio;
};

export type VocalsState = {
  /** The song has extracted vocals and a sync to place them. */
  available: boolean;
  on: boolean;
  setOn(v: boolean): void;
  volume: number;
  setVolume(v: number): void;
  /** Vocals are playing right now. */
  playing: boolean;
};

export const DRIFT_TOLERANCE = 0.08;
export const DRIFT_JUMP = 0.3;
const TICK_MS = 250;
const NUDGE = 0.03;
const NUDGE_MS = 1000;
const RETIME_SETTLE_MS = 150; // after the player's 120 ms retime debounce

const defaultAudio = (src: string): VocalsAudio => {
  const a = new Audio(src);
  a.preload = "auto";
  return a as VocalsAudio;
};

export function useVocals(p: PlayerState, options: VocalsOptions = {}): VocalsState {
  const { slug, info: fixedInfo, createAudio = defaultAudio } = options;
  const [fetched, setFetched] = useState<{ key: string; info: VocalsInfo | null } | null>(null);
  const [on, setOn] = useState(true);
  const [volume, setVolume] = useState(0.8);
  const [playingNow, setPlayingNow] = useState(false);
  const audioRef = useRef<VocalsAudio | null>(null);
  const nudgeUntil = useRef(0);
  const pRef = useRef(p);
  useEffect(() => {
    pRef.current = p;
  });

  // Ask the server whether this song has vocals, once per sync (Auto-sync's Accept makes them).
  const syncKey = p.sync?.createdAt ?? "";
  useEffect(() => {
    if (fixedInfo !== undefined || !slug || !syncKey) return;
    let live = true;
    fetch(`/api/songs/${encodeURIComponent(slug)}/audio`)
      .then((res) => (res.ok ? (res.json() as Promise<VocalsInfo>) : null))
      .then((info) => live && setFetched({ key: syncKey, info }))
      .catch(() => live && setFetched({ key: syncKey, info: null }));
    return () => {
      live = false;
    };
  }, [slug, syncKey, fixedInfo]);

  const info = fixedInfo !== undefined ? fixedInfo : fetched?.key === syncKey ? fetched.info : null;
  const available = !!p.sync && !!info?.vocals && (fixedInfo !== undefined || !!slug);
  const active = available && on && p.synced;

  // One audio element per song; dropped when vocals go away.
  useEffect(() => {
    if (!available) return;
    const src = slug ? `/api/songs/${encodeURIComponent(slug)}/audio/vocals` : "vocals";
    const a = createAudio(src);
    a.preservesPitch = true;
    audioRef.current = a;
    return () => {
      a.pause();
      audioRef.current = null;
      setPlayingNow(false);
    };
  }, [available, slug, createAudio]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
  }, [volume, available]);

  /** Bring the audio in line with the player. `hard` jumps instead of nudging. */
  const align = useCallback(
    (hard: boolean) => {
      const a = audioRef.current;
      if (!a) return;
      const clock = active ? pRef.current.syncClock() : null;
      if (!clock) {
        if (!a.paused) a.pause();
        setPlayingNow(false);
        return;
      }
      const shouldPlay = clock.playing && !clock.countIn && clock.rec >= 0;
      // the user's by-ear offset (positive = vocals later), in record seconds
      const target = Math.max(0, clock.rec - (getVocalsOffsetMs() / 1000) * clock.rate);
      if (!shouldPlay) {
        if (!a.paused) a.pause();
        setPlayingNow(false);
        // park on the spot the song will start from
        if (!clock.playing || clock.countIn) a.currentTime = target;
        return;
      }
      const now = Date.now();
      if (a.paused) {
        a.currentTime = target;
        a.playbackRate = clock.rate;
        void a.play().catch(() => setPlayingNow(false));
        setPlayingNow(true);
        return;
      }
      const drift = a.currentTime - target;
      if (hard || Math.abs(drift) > DRIFT_JUMP) {
        a.currentTime = target;
        a.playbackRate = clock.rate;
        nudgeUntil.current = 0;
      } else if (Math.abs(drift) > DRIFT_TOLERANCE) {
        // ahead → slow down a little, behind → speed up, for a second
        a.playbackRate = clock.rate * (drift > 0 ? 1 - NUDGE : 1 + NUDGE);
        nudgeUntil.current = now + NUDGE_MS;
      } else if (now >= nudgeUntil.current) {
        a.playbackRate = clock.rate;
      }
      setPlayingNow(true);
    },
    [active],
  );

  // Play / pause / switch / count-in end / drift: check on every change and every 250 ms while playing.
  useEffect(() => {
    align(false);
    if (!active || !p.playing) return;
    const id = setInterval(() => align(false), TICK_MS);
    return () => clearInterval(id);
  }, [align, active, p.playing]);

  // Seeking (next, prev, a line click, a tab click) while stopped: park on the new spot.
  useEffect(() => {
    if (!p.playing) align(true);
  }, [align, p.playing, p.pass, p.eventIndex]);

  // Tempo: follow the new rate once the player has re-timed its queue.
  useEffect(() => {
    if (!active || !p.playing) return;
    const t = setTimeout(() => align(true), RETIME_SETTLE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-anchor only when the tempo changes
  }, [p.bpm]);

  return { available, on, setOn, volume, setVolume, playing: playingNow };
}
