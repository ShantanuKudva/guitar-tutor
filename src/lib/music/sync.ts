import { z } from "zod";
import type { Line, Song } from "@/lib/song/schema";

/*
 * "Sync to recording": the times, in seconds from the start of the record, at which each lyric line
 * starts. Stored next to song.json as sync.json (never inside it), so the song schema doesn't change.
 *
 * Timing model ("follow like a guitarist"). Every position in the song is an absolute slot: the slots of
 * all earlier passes plus the slot inside the current pass. Each usable tap is an anchor (slot → record
 * seconds). The stretch between two anchors is a segment, and its raw factor is
 *   raw_i = (next anchor sec − anchor sec) / (slots between them × song seconds per slot).
 * The record's overall factor is the median of the tap-to-tap raw factors. Inside segment i the song plays
 * at a steady factor clamp(raw_i, overall / 1.15, overall × 1.15), starting exactly on the anchor:
 *   - record shorter than the segment: the notes that would fall at or after the next anchor are cut, and
 *     the next segment starts on its anchor;
 *   - record longer: the segment ends early and the player holds (silence) until the next anchor.
 * So recordTime() jumps at each anchor; segmentEnd() says where the current segment's time runs out.
 * Before the first tapped line the song plays at the overall factor and the time left over is the lead-in.
 * After the last anchor it plays at the overall factor. `end` adds a last anchor when the last line is
 * tapped, unless it would cut that line short (a sanity check against a too-early end).
 * All times here are at the song's own tempo; the player scales them by songBpm / bpm.
 */

export const SyncLineSchema = z.object({
  section: z.number().int().min(0),
  line: z.number().int().min(0),
  /** Seconds from the start of the recording where the line's bar starts (its first chord). */
  start: z.number().finite().min(0),
  /**
   * Seconds where the singer starts the line. Often before `start`: a pickup ("A | thousand candles…") is sung
   * over the previous bar. The lyric sheet highlights from here so the words lead into the chord like the record.
   */
  sung: z.number().finite().min(0).optional(),
});

export const SongSyncSchema = z.object({
  version: z.literal(1),
  createdAt: z.string().min(1),
  lines: z.array(SyncLineSchema).max(5000),
  /** Seconds from the start of the recording when the last line ends. Optional. */
  end: z.number().finite().min(0).optional(),
});

export type SyncLine = z.infer<typeof SyncLineSchema>;
export type SongSync = z.infer<typeof SongSyncSchema>;

/** A lyric line with its place in the timeline, as absolute slots. */
export type TimelineLine = { section: number; line: number; ref: Line; from: number; to: number };

/** One anchor: absolute slot → seconds from the start of the record, at song tempo. */
export type SyncAnchor = {
  slot: number;
  sec: number;
  /** The segment from here to the next anchor: its own stretch (record time / musical time). */
  raw: number;
  /** The factor the segment is played at: raw clamped to ±15% of the overall factor. */
  factor: number;
};

export type SyncTiming = {
  /** Seconds per slot at the song's own bpm. */
  slotSec: number;
  /** Absolute slot where each pass starts. */
  passStart: number[];
  /** Total slots in the song. */
  total: number;
  /** The record's overall tempo factor (median of the per-line stretches); 1 without a sync. */
  overall: number;
  /** Increasing in both slot and sec. Always at least one anchor. */
  anchors: SyncAnchor[];
  /**
   * Slots before this are skipped. Set when the record's intro is shorter than the sheet's: instead of
   * rushing the intro, the guitar joins part-way through so the intro ends on the first line's anchor.
   */
  skipBefore: number;
};

/**
 * Largest tempo change from the record's overall tempo that a line is played at (4%). Anything more is
 * handled by cutting a line's tail or holding before the next line, never by audibly speeding up.
 */
export const MAX_LOCAL_STRETCH = 1.04;

const riffTotal = (song: Song, riffId: string) => song.riffs.find((r) => r.id === riffId)?.length ?? 0;

/** Absolute slot where each pass starts, plus the song's total slots as the last entry. */
export function passOffsets(song: Song): number[] {
  const out = [0];
  for (const entry of song.arrangement) out.push(out[out.length - 1] + riffTotal(song, entry.riffId));
  return out;
}

/** Every lyric line (instrumental lines too) in the order the song plays them. */
export function timelineLines(song: Song): TimelineLine[] {
  const off = passOffsets(song);
  const out: TimelineLine[] = [];
  song.sections.forEach((sec, section) =>
    sec.lines.forEach((ref, line) => {
      const base = off[ref.pass];
      if (base === undefined) return;
      out.push({ section, line, ref, from: base + ref.fromSlot, to: base + ref.toSlot });
    }),
  );
  return out.sort((a, b) => a.from - b.from || a.section - b.section || a.line - b.line);
}

/** Taps that point at real lines, in timeline order, keeping only starts that move forward in time. */
const AD_LIB = /^(o+h+|wo+a*h*|ye+a+h*|hoo+h*|uh+|ah+|na+|la+|hey|ooh+|mm+|whoa+)$/i;

/** A line made only of filler syllables (oh, yeah, woah, hooh…), with no real words to time it by. */
export function isAdLib(lyric: string): boolean {
  const words = lyric.toLowerCase().replace(/[^a-z\s']/g, " ").split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every((w) => AD_LIB.test(w));
}

export function usableTaps(song: Song, sync: SongSync): { tl: TimelineLine; start: number; index: number }[] {
  const lines = timelineLines(song);
  const index = new Map(lines.map((l, i) => [`${l.section}:${l.line}`, i]));
  const taps = sync.lines
    .map((t) => ({ i: index.get(`${t.section}:${t.line}`), start: t.start }))
    .filter((t): t is { i: number; start: number } => t.i !== undefined)
    .sort((a, b) => a.i - b.i);
  const hasLyrics = lines.some((l) => l.ref.lyric.trim());
  const out: { tl: TimelineLine; start: number; index: number }[] = [];
  for (const t of taps) {
    const prev = out[out.length - 1];
    // Instrumental lines have no words to hear, so their start is a guess (often where the singing stopped).
    // Let the music place them instead: skip them, except as the very first anchor.
    if (prev && hasLyrics && !lines[t.i].ref.lyric.trim()) continue;
    // Ad-libs ("hooh yeah yeah", "woah oh") are heard unreliably and have no clear start: let the music
    // place them too.
    if (prev && hasLyrics && isAdLib(lines[t.i].ref.lyric)) continue;
    if (prev && (t.i === prev.index || t.start <= prev.start || lines[t.i].from <= prev.tl.from)) continue;
    out.push({ tl: lines[t.i], start: t.start, index: t.i });
  }
  return out;
}

const median = (v: number[]) => {
  const x = [...v].sort((p, q) => p - q);
  const m = Math.floor(x.length / 2);
  return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2;
};

/** Build the timing for a song. With no sync (or no usable taps) it is a straight line at song bpm. */
export function buildSyncTiming(song: Song, sync: SongSync | null | undefined): SyncTiming {
  const slotSec = 60 / song.meta.bpm / 4;
  const off = passOffsets(song);
  const total = off[off.length - 1];
  const passStart = off.slice(0, -1);
  const taps = sync ? usableTaps(song, sync) : [];
  if (!taps.length)
    return { slotSec, passStart, total, overall: 1, anchors: [{ slot: 0, sec: 0, raw: 1, factor: 1 }], skipBefore: 0 };

  const rawOf = (p: { slot: number; sec: number }, q: { slot: number; sec: number }) => (q.sec - p.sec) / ((q.slot - p.slot) * slotSec);
  const points = taps.map((t) => ({ slot: t.tl.from, sec: t.start }));
  const tapRaw = points.slice(1).map((q, k) => rawOf(points[k], q));
  const overall = tapRaw.length ? median(tapRaw) : 1;

  // the part before the first timed line plays at the overall factor; what's left of its start is lead-in
  const first = points[0];
  if (first.slot > 0) points.unshift({ slot: 0, sec: Math.max(0, first.sec - first.slot * slotSec * overall) });

  // `end` closes the last line when that line was tapped, unless it would cut the line short
  const last = taps[taps.length - 1];
  const lastLine = timelineLines(song).length - 1;
  if (sync?.end !== undefined && last.index === lastLine && last.tl.to > last.tl.from && sync.end > last.start) {
    const endPoint = { slot: last.tl.to, sec: sync.end };
    if (rawOf(points[points.length - 1], endPoint) >= overall / MAX_LOCAL_STRETCH) points.push(endPoint);
  }

  const lo = overall / MAX_LOCAL_STRETCH;
  const hi = overall * MAX_LOCAL_STRETCH;
  const anchors = points.map((p, i) => {
    const raw = i + 1 < points.length ? rawOf(p, points[i + 1]) : overall;
    return { ...p, raw, factor: Math.min(hi, Math.max(lo, raw)) };
  });
  // A squeezed first segment (the record's intro is shorter): join late instead of rushing. Move the first
  // anchor forward to the slot from which the overall tempo reaches the next anchor exactly on time.
  let skipBefore = 0;
  if (anchors.length > 1 && anchors[0].raw < lo) {
    const a0 = anchors[0];
    const a1 = anchors[1];
    const s0 = a1.slot - (a1.sec - a0.sec) / (slotSec * overall);
    if (s0 > a0.slot) {
      anchors[0] = { slot: s0, sec: a0.sec, raw: overall, factor: overall };
      skipBefore = s0;
    }
  }
  return { slotSec, passStart, total, overall, anchors, skipBefore };
}

/** Index of the last anchor at or before `abs`, or -1 before the first. */
function segmentIndex(timing: SyncTiming, abs: number): number {
  const a = timing.anchors;
  let lo = 0;
  let hi = a.length - 1;
  if (abs < a[0].slot) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (a[mid].slot <= abs) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Absolute slot for `slot` of arrangement pass `pass`. */
export function absSlot(timing: SyncTiming, pass: number, slot: number): number {
  return (timing.passStart[pass] ?? 0) + slot;
}

/**
 * Seconds from the start of the record (at song tempo) at which absolute slot `abs` is played: its
 * segment's anchor plus the slots since it at the segment's clamped factor. May be at or past
 * segmentEnd(), which means the slot is cut.
 */
export function recordTime(timing: SyncTiming, abs: number): number {
  const a = timing.anchors;
  const i = segmentIndex(timing, abs);
  if (i < 0) return a[0].sec - (a[0].slot - abs) * timing.slotSec * timing.overall;
  return a[i].sec + (abs - a[i].slot) * timing.slotSec * a[i].factor;
}

/** Record seconds where the segment holding `abs` ends: the next anchor's time, or Infinity after the last. */
export function segmentEnd(timing: SyncTiming, abs: number): number {
  const a = timing.anchors;
  const i = segmentIndex(timing, abs);
  return i + 1 < a.length ? a[i + 1].sec : Infinity;
}

/** True when `abs` falls at or after its segment's end, so the player skips it. */
export function isCut(timing: SyncTiming, abs: number): boolean {
  return abs < timing.skipBefore - 1e-9 || recordTime(timing, abs) >= segmentEnd(timing, abs) - 1e-9;
}

export type SegmentStats = {
  fromSlot: number;
  toSlot: number;
  start: number;
  end: number;
  raw: number;
  factor: number;
  /** Seconds of silence before the next anchor (record longer than the segment at its factor). */
  hold: number;
  /** Slots cut off the segment's end (record shorter). */
  cutSlots: number;
};

/** Per segment between two anchors: stretch, factor used, hold and cut. For reports and tests. */
export function segmentStats(timing: SyncTiming): SegmentStats[] {
  const a = timing.anchors;
  return a.slice(0, -1).map((p, i) => {
    const q = a[i + 1];
    const played = (q.slot - p.slot) * timing.slotSec * p.factor;
    const window = q.sec - p.sec;
    return {
      fromSlot: p.slot,
      toSlot: q.slot,
      start: p.sec,
      end: q.sec,
      raw: p.raw,
      factor: p.factor,
      hold: Math.max(0, window - played),
      cutSlots: Math.max(0, (played - window) / (timing.slotSec * p.factor)),
    };
  });
}

/** Problems with a sync for this song, for the PUT route. Empty when every tap points at a real line. */
export function syncProblems(song: Song, sync: SongSync): string[] {
  const out: string[] = [];
  sync.lines.forEach((t, i) => {
    if (!song.sections[t.section]?.lines[t.line]) out.push(`lines[${i}]: no line ${t.line} in section ${t.section}`);
  });
  return out;
}
