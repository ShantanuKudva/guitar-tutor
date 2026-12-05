// Synthetic songs and onsets for the rhythm tests. Made-up music, no real tab or lyrics.
import type { SongSync } from "@/lib/music/sync";
import type { Song } from "@/lib/song/schema";
import type { Onset, OnsetAnalysis } from "../fit";

/** A note on the strict grid: step inside the riff, string (0 = high e), fret. */
export type GridNote = { step: number; s: number; f: number; slide?: boolean };

/** Six rows of `total` characters plus a closing "|", with `notes` written in. */
export function gridRows(total: number, notes: GridNote[]): string[] {
  const rows = Array.from({ length: 6 }, () => [..."-".repeat(total), "|"]);
  for (const n of notes) {
    const text = String(n.f);
    if (n.slide) rows[n.s][n.step - 1] = "/";
    for (let k = 0; k < text.length; k++) rows[n.s][n.step + k] = text[k];
  }
  return rows.map((r) => r.join(""));
}

export const SLOT = 0.25; // seconds per 16th at 60 bpm
export const LEAD = 2; // seconds before the first pass
export const PASS_SEC = 32 * SLOT;

/**
 * A 60 bpm song with one two-bar riff ("A" bar, then "B" bar) played `passes` times, one lyric line per
 * pass, strict grid. The tab's steps are `tab` (one list per bar); each note is on its own string so
 * neighbouring steps never touch.
 */
export function makeSong(tab: [number[], number[]], passes = 3): Song {
  const notes: GridNote[] = [];
  tab.forEach((steps, bar) => steps.forEach((st, i) => notes.push({ step: bar * 16 + st, s: i % 6, f: (i % 3) + 1 })));
  return {
    meta: {
      title: "Grid Study",
      artist: "Guitar Tutor",
      instrument: "acoustic",
      categories: ["fingerpicking"],
      difficulty: 1,
      tuning: ["E", "A", "D", "G", "B", "E"],
      capo: 0,
      key: "A",
      bpm: 60,
      source: "test",
      importedAt: "2026-01-01T00:00:00.000Z",
    },
    chords: {
      A: { frets: [0, 2, 2, 2, 0, null], fingers: [0, 3, 2, 1, 0, 0] },
      B: { frets: [2, 4, 4, 4, 2, null], fingers: [1, 4, 3, 2, 1, 0], barre: 2 },
    },
    riffs: [
      {
        id: "r",
        name: "Riff",
        rows: gridRows(32, notes),
        chords: [
          { name: "A", col: 0 },
          { name: "B", col: 16 },
        ],
        slots: [16, 16],
      },
    ],
    arrangement: Array.from({ length: passes }, () => ({ riffId: "r", dynamic: "mf" as const })),
    sections: [
      {
        name: "Verse",
        lines: Array.from({ length: passes }, (_, pass) => ({
          chords: [
            { name: "A", pos: 0 },
            { name: "B", pos: 10 },
          ],
          lyric: `la la la la line ${pass + 1}`,
          riffId: "r",
          pass,
          fromSlot: 0,
          toSlot: 32,
        })),
      },
    ],
  };
}

/** A sync where pass k starts at LEAD + k × PASS_SEC. */
export function makeSync(passes = 3): SongSync {
  return {
    version: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    lines: Array.from({ length: passes }, (_, k) => ({ section: 0, line: k, start: LEAD + k * PASS_SEC })),
    end: LEAD + passes * PASS_SEC,
  };
}

/** Onsets at the given riff steps for every pass. `mod` can move, drop (null) or add onsets per pass. */
export function makeOnsets(
  steps: number[],
  passes = 3,
  mod: (pass: number, step: number, t: number) => number | null = (_p, _s, t) => t,
  extra: Onset[] = [],
): OnsetAnalysis {
  const onsets: Onset[] = [];
  for (let pass = 0; pass < passes; pass++) {
    for (const st of steps) {
      const t = mod(pass, st, LEAD + pass * PASS_SEC + st * SLOT);
      if (t !== null) onsets.push({ t, strength: 1 });
    }
  }
  const duration = LEAD + passes * PASS_SEC + 4;
  const beats: number[] = [];
  for (let t = 0; t < duration; t += 1) beats.push(t);
  return { onsets: [...onsets, ...extra].sort((a, b) => a.t - b.t), beats, tempo: 60, duration };
}
