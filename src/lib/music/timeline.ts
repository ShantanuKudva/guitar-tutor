import { riffMeter, type Riff, type Song } from "@/lib/song/schema";
import { parseRiff, type ParsedRiff } from "./tab";
import { secondsAt } from "./meter";

/** One step of whole-song playback: event `eventIndex` of the riff played on arrangement pass `pass`. */
export type TimelineStep = { pass: number; riffId: string; eventIndex: number; slot: number };

export type LineRef = { sectionIndex: number; lineIndex: number };

/** Riff played on an arrangement pass, or undefined when the pass is out of range. */
export function riffForPass(song: Song, pass: number): Riff | undefined {
  const entry = song.arrangement[pass];
  return entry ? song.riffs.find((r) => r.id === entry.riffId) : undefined;
}

/** Parse every riff once, keyed by id. */
export function parseSongRiffs(song: Song): Record<string, ParsedRiff> {
  return Object.fromEntries(song.riffs.map((r) => [r.id, parseRiff(r, riffMeter(song, r))]));
}

/**
 * When every note of the whole song starts, in seconds from the first pass, at the song's tempo (or `bpm`):
 * ticks × 60 / bpm / 24, with each pass starting where the previous riff ended.
 */
export function noteTimes(song: Song, bpm = song.meta.bpm): { pass: number; string: number; fret: number; seconds: number }[] {
  const byId = new Map(song.riffs.map((r) => [r.id, r]));

  const out: { pass: number; string: number; fret: number; seconds: number }[] = [];
  let start = 0;
  song.arrangement.forEach((entry, pass) => {
    const riff = byId.get(entry.riffId);
    if (!riff) return;
    for (const n of riff.notes) out.push({ pass, string: n.string, fret: n.fret, seconds: secondsAt(start + n.slot, bpm) });
    start += riff.length;
  });
  return out;
}

/** Every event of every pass, in playback order. */
export function buildTimeline(song: Song, parsed: Record<string, ParsedRiff> = parseSongRiffs(song)): TimelineStep[] {
  const out: TimelineStep[] = [];
  song.arrangement.forEach((entry, pass) => {
    const p = parsed[entry.riffId];
    if (!p) return;
    p.events.forEach((e, eventIndex) => out.push({ pass, riffId: entry.riffId, eventIndex, slot: e.slot }));
  });
  return out;
}

/** The lyric line covering tick `slot` on `pass` (fromSlot ≤ slot < toSlot), or null. */
export function lineAt(song: Song, pass: number, slot: number): LineRef | null {
  for (let sectionIndex = 0; sectionIndex < song.sections.length; sectionIndex++) {
    const lines = song.sections[sectionIndex].lines;
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      const l = lines[lineIndex];
      if (l.pass === pass && slot >= l.fromSlot && slot < l.toSlot) return { sectionIndex, lineIndex };
    }
  }
  return null;
}
