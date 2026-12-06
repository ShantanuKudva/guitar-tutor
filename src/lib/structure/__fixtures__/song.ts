// Synthetic songs for the structure tests. Made-up music and words, no real tab or lyrics.
import { timelineLines, type SongSync } from "@/lib/music/sync";
import type { Note, Riff, Song } from "@/lib/song/schema";

/** Seconds per bar at the fixtures' 60 bpm. */
export const BAR_SEC = 4;

/**
 * A riff from one chord name per bar. Each bar has four notes on the beat, on strings 0–3, all at fret
 * `bar + 1`, so a copied bar can be recognised by its frets. Bars in a row with the same chord share one chord entry.
 */
export function makeRiff(id: string, bars: string[]): Riff {
  const chords: { name: string; slot: number }[] = [];
  const notes: Note[] = [];
  bars.forEach((name, b) => {
    if (chords[chords.length - 1]?.name !== name) chords.push({ name, slot: b * 16 });
    for (let beat = 0; beat < 4; beat++) notes.push({ slot: b * 16 + beat * 4, string: beat, fret: b + 1 });
  });
  return { id, name: `Riff ${id}`, length: bars.length * 16, chords, notes };
}

export type FixtureLine = { section?: string; pass: number; lyric: string; from?: number; to?: number; pos?: number[] };

/**
 * A 60 bpm song. `riffs` maps riff id → chord per bar, `passes` lists the riff of each arrangement entry, and
 * each line covers [from, to) of its pass (default: the whole riff). Line chords are the riff's chords in that
 * range, placed at `pos` in the lyric (default 0).
 */
export function makeStructSong(riffs: Record<string, string[]>, passes: string[], lines: FixtureLine[]): Song {
  const built = Object.entries(riffs).map(([id, bars]) => makeRiff(id, bars));
  const names = [...new Set(Object.values(riffs).flat())];
  const sections: Song["sections"] = [];
  for (const l of lines) {
    const name = l.section ?? "Verse";
    let sec = sections[sections.length - 1];
    if (!sec || sec.name !== name) sections.push((sec = { name, lines: [] }));
    const riff = built.find((r) => r.id === passes[l.pass])!;
    const from = l.from ?? 0;
    const to = l.to ?? riff.length;
    const inRange = riff.chords.filter((c, k) => {
      const end = k + 1 < riff.chords.length ? riff.chords[k + 1].slot : riff.length;
      return c.slot < to && end > from;
    });
    sec.lines.push({
      chords: inRange.map((c, k) => ({ name: c.name, pos: l.pos?.[k] ?? 0 })),
      lyric: l.lyric,
      riffId: riff.id,
      pass: l.pass,
      fromSlot: from,
      toSlot: to,
    });
  }
  return {
    formatVersion: 2,
    meta: {
      title: "Bar Study",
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
    chords: Object.fromEntries(names.map((n) => [n, { frets: [0, 2, 2, 2, 0, null], fingers: [0, 3, 2, 1, 0, 0] }])),
    riffs: built,
    arrangement: passes.map((riffId) => ({ riffId, dynamic: "mf" as const })),
    sections,
  };
}

/**
 * A sync where each timeline line lasts `bars[i]` bars of the record (at `factor` × 4 s per bar), starting at
 * `lead` seconds. `end` closes the last line.
 */
export function syncFromBars(song: Song, bars: number[], opts: { factor?: number; lead?: number } = {}): SongSync {
  const factor = opts.factor ?? 1;
  let t = opts.lead ?? 1;
  const lines = timelineLines(song).map((l, i) => {
    const out = { section: l.section, line: l.line, start: +t.toFixed(3) };
    t += (bars[i] ?? (l.to - l.from) / 16) * BAR_SEC * factor;
    return out;
  });
  return { version: 1, createdAt: "2026-01-01T00:00:00.000Z", lines, end: +t.toFixed(3) };
}

/** Beats every second (60 bpm) from 0 to `until`. */
export const beatsTo = (until: number) => Array.from({ length: Math.ceil(until) + 1 }, (_, i) => i);
