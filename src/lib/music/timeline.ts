import type { Riff, Song } from "@/lib/song/schema";
import { parseRiff, type ParsedRiff } from "./tab";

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
  return Object.fromEntries(song.riffs.map((r) => [r.id, parseRiff(r)]));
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

/** The lyric line covering `slot` on `pass` (fromSlot ≤ slot < toSlot), or null. */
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
