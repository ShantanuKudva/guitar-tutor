// Synthetic songs and onsets for the rhythm tests. Made-up music, no real tab or lyrics.
import type { SongSync } from "@/lib/music/sync";
import type { Note, Song } from "@/lib/song/schema";
import type { Onset, OnsetAnalysis } from "../fit";

/** A test note: step inside the riff, string (0 = high e), fret, and an optional slide. */
export type GridNote = { step: number; s: number; f: number; slide?: boolean };

/** Song notes from test notes, sorted; a slide starts from the last fret on its string (or 0). */
export function gridNotes(notes: GridNote[]): Note[] {
  const sorted = [...notes].sort((a, b) => a.step - b.step || a.s - b.s);
  const last: number[] = [];
  return sorted.map((n) => {
    const out: Note = { slot: n.step, string: n.s, fret: n.f };
    if (n.slide) out.slide = { from: last[n.s] ?? 0 };
    last[n.s] = n.f;
    return out;
  });
}

export const SLOT = 0.25; // seconds per 16th at 60 bpm
export const LEAD = 2; // seconds before the first pass
export const PASS_SEC = 32 * SLOT;

/**
 * A 60 bpm song with one two-bar riff ("A" bar, then "B" bar) played `passes` times, one lyric line per
 * pass. The tab's steps are `tab` (one list per bar); each note is on its own string.
 */
export function makeSong(tab: [number[], number[]], passes = 3): Song {
  const notes: GridNote[] = [];
  tab.forEach((steps, bar) => steps.forEach((st, i) => notes.push({ step: bar * 16 + st, s: i % 6, f: (i % 3) + 1 })));
  return {
    formatVersion: 2,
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
        length: 32,
        chords: [
          { name: "A", slot: 0 },
          { name: "B", slot: 16 },
        ],
        notes: gridNotes(notes),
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
