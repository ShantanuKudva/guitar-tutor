// Pure: writes fitted note steps back into a song's riff notes, and builds the report the review screen
// shows. See docs/rhythm.md.
import { parseRiff } from "@/lib/music/tab";
import type { Riff, Song } from "@/lib/song/schema";
import type { BarFit, FitResult, RiffFit } from "./fit";

export type ReportBar = {
  bar: number;
  chord: string;
  before: number[];
  after: number[];
  confidence: number;
  changed: boolean;
  flagged: boolean;
  /** Why a flagged bar was left alone. ("no_room" only appears in results made before format v2.) */
  reason?: "few_notes" | "not_in_record" | "no_room";
  /** For "no_room" (pre-v2 results): the steps the record suggested. */
  wanted?: number[];
};

export type RhythmReport = {
  riffs: { id: string; name: string; bars: ReportBar[] }[];
  summary: { bars: number; changed: number; flagged: number; riffsChanged: number; text: string };
};

/**
 * The riff with each event moved to `slots` (riff slots, one per parseRiff event, in order), frets unchanged.
 * Notes are data, so any placement can be written: neighbouring 16ths on one string are fine. Returns null
 * only when the slots are unusable: the wrong count, not strictly increasing, or outside the riff.
 */
export function placeNotes(riff: Riff, slots: number[]): Riff | null {
  const p = parseRiff(riff);
  if (slots.length !== p.events.length) return null;
  for (let i = 0; i < slots.length; i++) {
    if (!Number.isInteger(slots[i]) || slots[i] < 0 || slots[i] >= riff.length) return null;
    if (i > 0 && slots[i] <= slots[i - 1]) return null;
  }
  const to = new Map(p.events.map((e, i) => [e.slot, slots[i]]));
  const notes = riff.notes
    .map((n) => ({ ...n, slot: to.get(n.slot) ?? n.slot }))
    .sort((a, b) => a.slot - b.slot || a.string - b.string);
  return { ...riff, notes };
}

/** Applies a riff's fitted bars: every changed bar's notes move to the steps the record has them on. */
function applyRiff(riff: Riff, fit: RiffFit): { riff: Riff; bars: ReportBar[] } {
  const p = parseRiff(riff);
  const slots = p.events.map((e) => e.slot);
  const bars: ReportBar[] = fit.bars.map((b: BarFit) => {
    const base: ReportBar = { bar: b.bar, chord: b.chord, before: b.before, after: b.after, confidence: b.confidence, changed: b.changed, flagged: b.flagged };
    if (b.flagged) return { ...base, reason: b.passes ? "few_notes" : "not_in_record" };
    if (!b.changed) return base;
    const idx = p.events.flatMap((e, i) => (e.slot >= b.startSlot && e.slot < b.startSlot + b.length ? [i] : []));
    idx.forEach((ev, k) => (slots[ev] = b.startSlot + b.after[k]));
    return base;
  });
  const placed = placeNotes(riff, slots);
  // fit.ts keeps each bar's steps strictly increasing inside the bar, so this only fails on a broken fit
  if (!placed) return { riff, bars: bars.map((b) => (b.changed ? { ...b, after: b.before, changed: false } : b)) };
  return { riff: placed, bars };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function summaryText(changed: number, bars: number, riffsChanged: number, flagged: number): string {
  const head = changed
    ? `Moved notes in ${changed} of ${plural(bars, "bar")}, across ${plural(riffsChanged, "riff")}.`
    : `No changes needed in ${plural(bars, "bar")}.`;
  const tail = flagged ? ` ${plural(flagged, "bar was", "bars were")} left as written. Check ${flagged === 1 ? "it" : "them"} by ear.` : "";
  return head + tail;
}

/** A copy of the song with each riff's fitted bars written in, and the report. Chords, lengths and frets stay the same. */
export function rewriteSong(song: Song, fit: FitResult): { song: Song; report: RhythmReport } {
  const byId = new Map(fit.riffs.map((r) => [r.id, r]));
  const reportRiffs: RhythmReport["riffs"] = [];
  const riffs = song.riffs.map((riff) => {
    const f = byId.get(riff.id);
    if (!f) return riff;
    const { riff: out, bars } = applyRiff(riff, f);
    reportRiffs.push({ id: riff.id, name: riff.name, bars: bars.filter((b) => b.before.length) });
    return out;
  });
  const all = reportRiffs.flatMap((r) => r.bars);
  const changed = all.filter((b) => b.changed).length;
  const flagged = all.filter((b) => b.flagged).length;
  const riffsChanged = reportRiffs.filter((r) => r.bars.some((b) => b.changed)).length;
  return {
    song: { ...song, riffs },
    report: { riffs: reportRiffs, summary: { bars: all.length, changed, flagged, riffsChanged, text: summaryText(changed, all.length, riffsChanged, flagged) } },
  };
}
