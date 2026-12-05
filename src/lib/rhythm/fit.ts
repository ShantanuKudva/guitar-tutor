// Pure: fits the notes inside each bar of a song's riffs to the guitar onsets heard in the record.
// No I/O, so it is unit-tested with synthetic onsets. See docs/rhythm.md.
import { timelineLines, usableTaps, type SongSync } from "@/lib/music/sync";
import { parseRiff, type ParsedRiff } from "@/lib/music/tab";
import type { Song } from "@/lib/song/schema";

/** One note start heard in the guitar stem: seconds from the start of the record, strength 0..1. */
export type Onset = {
  t: number;
  strength: number;
  /** Pitch classes that start at this onset, 12 values 0..1 with C first. Optional. */
  chroma?: number[];
};

/** What tools/audio/onsets.py writes. */
export type OnsetAnalysis = {
  onsets: Onset[];
  beats: number[];
  tempo: number;
  duration: number;
  /** "guitar" (6-stem Demucs), "no_vocals" (fallback) or "mix" (no separation). */
  stem?: string;
};

/** Absolute slot (all earlier passes plus the slot inside the pass) → seconds from the start of the record. */
export type RecordClock = (abs: number) => number;

export type FitOptions = {
  /** Slots per bar. 16 for 4/4. */
  barSlots: number;
  /** Bars whose share of matched notes (across all passes) is below this are left alone and flagged. */
  minConfidence: number;
  /** Cost of a tab note with no onset, in slots. */
  eventGap: number;
  /** Cost of skipping an onset of typical strength, in slots. Weak onsets are cheaper to skip. */
  onsetGap: number;
  /** A note is never matched to an onset further than this from where the tab has it, in slots. */
  maxShift: number;
  /** Snap a bar's downbeat to the record's beat grid when a beat is within this fraction of a beat. */
  beatSnap: number;
  /** Extra cost, in slots, of matching a note to an onset whose new pitches don't include the note's. */
  pitchWeight: number;
};

export const DEFAULT_FIT: FitOptions = { barSlots: 16, minConfidence: 0.6, eventGap: 2, onsetGap: 0.8, maxShift: 3, beatSnap: 0.35, pitchWeight: 1.5 };

export type BarFit = {
  /** Bar number inside the riff, from 0. */
  bar: number;
  /** First slot of the bar inside the riff. */
  startSlot: number;
  /** Slots in the bar (16, or less for a short last bar). */
  length: number;
  /** Chord names played in the bar, e.g. "F G". */
  chord: string;
  /** Step of each note event inside the bar, before and after the fit. */
  before: number[];
  after: number[];
  /** Share of the bar's note events matched to an onset, over every pass of the riff (0..1). */
  confidence: number;
  changed: boolean;
  /** Left alone because too few notes were heard (or the bar was never found in the record). */
  flagged: boolean;
  /** Passes of the riff whose bar fell inside the record. */
  passes: number;
};

export type RiffFit = {
  id: string;
  name: string;
  bars: BarFit[];
  /** New riff slot for every event of parseRiff(riff).events, in order. */
  slots: number[];
};

export type FitResult = {
  riffs: RiffFit[];
  /** The onsets' constant lag behind the beat grid, in slots (removed before matching). */
  lag?: number;
};

const median = (v: number[]) => {
  const x = [...v].sort((a, b) => a - b);
  const m = Math.floor(x.length / 2);
  return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2;
};

/** Absolute slot where each arrangement pass starts, plus the song's total as the last entry. */
export function passStarts(song: Song): number[] {
  const total = (id: string) => song.riffs.find((r) => r.id === id)?.slots.reduce((a, b) => a + b, 0) ?? 0;
  const out = [0];
  for (const a of song.arrangement) out.push(out[out.length - 1] + total(a.riffId));
  return out;
}

/**
 * Where each absolute slot is in the record, from the accepted sync: a straight line between the timed
 * line starts (and `end`), extended at the record's typical rate before the first and after the last.
 * This is the record's real clock, without the player's tempo clamping. Null when the sync has no usable line.
 */
export function recordClock(song: Song, sync: SongSync | null | undefined): RecordClock | null {
  if (!sync) return null;
  const taps = usableTaps(song, sync);
  if (!taps.length) return null;
  const pts = taps.map((t) => ({ slot: t.tl.from, sec: t.start }));
  const last = taps[taps.length - 1];
  if (sync.end !== undefined && last.index === timelineLines(song).length - 1 && sync.end > last.start && last.tl.to > last.tl.from)
    pts.push({ slot: last.tl.to, sec: sync.end });
  const rates = pts.slice(1).map((q, i) => (q.sec - pts[i].sec) / (q.slot - pts[i].slot));
  const rate = rates.length ? median(rates) : 60 / song.meta.bpm / 4;
  return (abs: number) => {
    if (abs <= pts[0].slot) return pts[0].sec - (pts[0].slot - abs) * rate;
    for (let i = 1; i < pts.length; i++) {
      if (abs <= pts[i].slot) {
        const p = pts[i - 1];
        const q = pts[i];
        return p.sec + ((abs - p.slot) / (q.slot - p.slot)) * (q.sec - p.sec);
      }
    }
    const z = pts[pts.length - 1];
    return z.sec + (abs - z.slot) * rate;
  };
}

/** A bar placed on the record: knots at every beat (slot 4k → seconds), snapped to the beat grid when close. */
export type BarWindow = { start: number; end: number; knots: { pos: number; t: number }[] };

/** Index of the first value ≥ x in a sorted array. */
function lowerBound(a: number[], x: number): number {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Beats near `t` (within `span` seconds), as the median gap between them. */
function localBeat(beats: number[], t: number, span = 6): number | null {
  const from = lowerBound(beats, t - span);
  const to = lowerBound(beats, t + span);
  const gaps: number[] = [];
  for (let i = from + 1; i < to; i++) gaps.push(beats[i] - beats[i - 1]);
  return gaps.length >= 3 ? median(gaps) : null;
}

/** Nearest beat to `t` within `tol` seconds, or null. */
function nearestBeat(beats: number[], t: number, tol: number): number | null {
  const j = lowerBound(beats, t);
  let best: number | null = null;
  for (const c of [beats[j - 1], beats[j]]) {
    if (c === undefined || Math.abs(c - t) > tol) continue;
    if (best === null || Math.abs(c - t) < Math.abs(best - t)) best = c;
  }
  return best;
}

/**
 * Places a bar on the record. The downbeat comes from the sync clock, snapped to the nearest beat of the
 * record's beat grid. The bar's length comes from the beat grid too (its local beat, folded to the
 * quarter note the sync implies), so a lyric line that is stretched in the sync doesn't stretch its bars.
 * Each later beat is nudged onto a beat when one is very close. Without beats it is the sync clock alone.
 */
export function barWindow(clock: RecordClock, beats: number[], absStart: number, length: number, beatSnap = DEFAULT_FIT.beatSnap): BarWindow {
  const t0 = clock(absStart);
  const quarterClock = (clock(absStart + length) - t0) / (length / 4);
  let beat = beats.length ? localBeat(beats, t0) : null;
  if (beat === null || !(quarterClock > 0)) {
    const knots: { pos: number; t: number }[] = [];
    for (let pos = 0; pos <= length; pos += 4) knots.push({ pos, t: clock(absStart + pos) });
    if (length % 4) knots.push({ pos: length, t: clock(absStart + length) });
    return { start: knots[0].t, end: knots[knots.length - 1].t, knots };
  }
  // the beat tracker may count eighths or half notes; fold its beat to the quarter note
  while (beat < quarterClock / 1.5) beat *= 2;
  while (beat > quarterClock * 1.5) beat /= 2;
  const start = nearestBeat(beats, t0, beatSnap * beat) ?? t0;
  const knots = [{ pos: 0, t: start }];
  for (let pos = 4; pos < length + 4; pos += 4) {
    const p = Math.min(pos, length);
    const prev = knots[knots.length - 1];
    const guess = prev.t + ((p - prev.pos) / 4) * beat;
    const t = nearestBeat(beats, guess, 0.12 * beat) ?? guess;
    knots.push({ pos: p, t: t > prev.t ? t : guess });
  }
  return { start, end: knots[knots.length - 1].t, knots };
}

/** Seconds → fractional slot inside the bar (may be < 0 or > length). */
export function posInBar(w: BarWindow, t: number): number {
  const k = w.knots;
  let i = 1;
  while (i < k.length - 1 && t > k[i].t) i++;
  const p = k[i - 1];
  const q = k[i];
  return p.pos + ((t - p.t) / (q.t - p.t)) * (q.pos - p.pos);
}

/** 0 when the onset's new pitches include all of the note's pitch classes, up to `weight` when none. */
export function pitchCost(pcs: number[] | undefined, chroma: number[] | undefined, weight: number): number {
  if (!weight || !pcs?.length || !chroma || chroma.length !== 12) return 0;
  const sim = pcs.reduce((a, pc) => a + (chroma[pc] ?? 0), 0) / pcs.length;
  return weight * (1 - Math.min(1, Math.max(0, sim)));
}

const NOTE_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Pitch class (C = 0) of a note name like "E", "F#" or "B♭". */
export function pitchClass(name: string): number {
  const base = NOTE_PC[name[0]] ?? 0;
  const acc = name.slice(1);
  const shift = acc === "#" || acc === "♯" ? 1 : acc === "b" || acc === "♭" ? -1 : 0;
  return (base + shift + 12) % 12;
}

/** Sounding pitch classes of an event's notes. Rows are high e first, tuning low to high; frets count from the capo. */
export function eventPitches(song: Song, notes: { s: number; f: number }[]): number[] {
  const t = song.meta.tuning;
  return [...new Set(notes.map((n) => (pitchClass(t[5 - n.s] ?? "E") + song.meta.capo + n.f) % 12))];
}

/**
 * Monotonic alignment of the tab's note events (expected positions, in slots) with the onsets heard in
 * the bar (positions in slots). Needleman-Wunsch: matching costs the distance, skipping a tab note costs
 * `eventGap`, skipping an onset costs `onsetGap` scaled by its strength. Returns the matched onset's
 * position for each event, or null.
 */
export function alignBar(
  expected: number[],
  onsets: { pos: number; strength: number; chroma?: number[] }[],
  opts: Pick<FitOptions, "eventGap" | "onsetGap" | "maxShift"> & { pitchWeight?: number } = DEFAULT_FIT,
  pitches?: number[][],
): (number | null)[] {
  const n = expected.length;
  const m = onsets.length;
  const ref = m ? median(onsets.map((o) => o.strength)) || 1 : 1;
  const skipOnset = onsets.map((o) => opts.onsetGap * Math.min(1.5, Math.max(0.25, o.strength / ref)));
  const D: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(Infinity));
  const B: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0)); // 1 match, 2 skip event, 3 skip onset
  D[0][0] = 0;
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      if (i === 0 && j === 0) continue;
      let best = Infinity;
      let how = 0;
      if (i > 0 && j > 0) {
        const d = Math.abs(expected[i - 1] - onsets[j - 1].pos);
        const cost = d + pitchCost(pitches?.[i - 1], onsets[j - 1].chroma, opts.pitchWeight ?? 0);
        if (d <= opts.maxShift && D[i - 1][j - 1] + cost < best) {
          best = D[i - 1][j - 1] + cost;
          how = 1;
        }
      }
      if (i > 0 && D[i - 1][j] + opts.eventGap < best) {
        best = D[i - 1][j] + opts.eventGap;
        how = 2;
      }
      if (j > 0 && D[i][j - 1] + skipOnset[j - 1] < best) {
        best = D[i][j - 1] + skipOnset[j - 1];
        how = 3;
      }
      D[i][j] = best;
      B[i][j] = how;
    }
  }
  const out: (number | null)[] = new Array(n).fill(null);
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const how = B[i][j];
    if (how === 1) {
      out[i - 1] = onsets[j - 1].pos;
      i--;
      j--;
    } else if (how === 2) i--;
    else j--;
  }
  return out;
}

/** Matched positions → slots for one pass: rounded, first note on the downbeat when within a slot of it, one note per slot. */
export function passSlots(matched: (number | null)[], length: number): (number | null)[] {
  const out: (number | null)[] = [];
  let prev = -1;
  matched.forEach((pos, i) => {
    if (pos === null) return out.push(null);
    let s = Math.round(pos);
    const firstMatched = out.every((x) => x === null);
    if (i === 0 && firstMatched && pos < 1) s = 0;
    s = Math.min(length - 1, Math.max(0, s));
    if (s <= prev) return out.push(null); // two notes on one slot: keep the earlier match only
    prev = s;
    out.push(s);
  });
  return out;
}

/** Median of one event's slots across passes; with an even count, the middle value nearest the tab's own slot. */
export function pickSlot(values: number[], original: number): number {
  const x = [...values].sort((a, b) => a - b);
  const m = Math.floor(x.length / 2);
  if (x.length % 2) return x[m];
  const a = x[m - 1];
  const b = x[m];
  return Math.abs(a - original) <= Math.abs(b - original) ? a : b;
}

/**
 * Final steps of a bar: chosen slots for matched events, unmatched ones placed between their neighbours in
 * proportion to where the tab has them, then forced to strictly increase inside 0..length-1.
 */
export function settleBar(before: number[], chosen: (number | null)[], length: number): number[] {
  const n = before.length;
  if (n > length) return [...before];
  const out = chosen.map((c) => c);
  for (let i = 0; i < n; i++) {
    if (out[i] !== null) continue;
    let p = i - 1;
    while (p >= 0 && chosen[p] === null) p--;
    let q = i + 1;
    while (q < n && chosen[q] === null) q++;
    const pv = p >= 0 ? (chosen[p] as number) : null;
    const qv = q < n ? (chosen[q] as number) : null;
    if (pv !== null && qv !== null && before[q] !== before[p]) out[i] = Math.round(pv + ((before[i] - before[p]) / (before[q] - before[p])) * (qv - pv));
    else if (pv !== null) out[i] = pv + (before[i] - before[p]);
    else if (qv !== null) out[i] = qv - (before[q] - before[i]);
    else out[i] = before[i];
  }
  const s = out as number[];
  for (let i = 0; i < n; i++) s[i] = Math.max(s[i], i, i > 0 ? s[i - 1] + 1 : 0);
  for (let i = n - 1; i >= 0; i--) s[i] = Math.min(s[i], length - (n - i), i < n - 1 ? s[i + 1] - 1 : length - 1);
  return s;
}

type BarEvents = { bar: number; startSlot: number; length: number; chord: string; events: number[] /* indexes into parsed.events */ };

function barsOf(p: ParsedRiff, barSlots: number): BarEvents[] {
  const out: BarEvents[] = [];
  for (let start = 0, bar = 0; start < p.total; start += barSlots, bar++) {
    const length = Math.min(barSlots, p.total - start);
    const names: string[] = [];
    for (const seg of p.segments) {
      if (seg.startSlot < start + length && seg.startSlot + seg.slots > start && names[names.length - 1] !== seg.name) names.push(seg.name);
    }
    const events = p.events.flatMap((e, i) => (e.slot >= start && e.slot < start + length ? [i] : []));
    out.push({ bar, startSlot: start, length, chord: names.join(" "), events });
  }
  return out;
}

/**
 * Fits every riff. For each pass of a riff, each bar is placed on the record (sync clock + beat grid),
 * its note events are aligned with the onsets in it, and the matched onsets become 16th-note steps.
 * Across the passes each event takes the median step; a bar changes only when at least `minConfidence`
 * of its events were matched over all passes.
 */
export function fitRhythm(song: Song, clock: RecordClock, analysis: OnsetAnalysis, options: Partial<FitOptions> = {}): FitResult {
  const opts = { ...DEFAULT_FIT, ...options };
  const onsets = [...analysis.onsets].sort((a, b) => a.t - b.t);
  const times = onsets.map((o) => o.t);
  const beats = [...analysis.beats].sort((a, b) => a - b);
  const starts = passStarts(song);
  const duration = analysis.duration || Infinity;

  type Heard = { pos: number; strength: number; chroma?: number[] };
  type Job = { riff: number; bar: number; heard: Heard[] };
  const parsed = song.riffs.map((r) => parseRiff(r));
  const barLists = parsed.map((p) => barsOf(p, opts.barSlots));

  // 1. place every bar of every pass on the record and collect the onsets inside it
  const jobs: Job[] = [];
  const used = barLists.map((bars) => bars.map(() => 0));
  song.arrangement.forEach((a, pass) => {
    const ri = song.riffs.findIndex((r) => r.id === a.riffId);
    if (ri < 0) return;
    barLists[ri].forEach((b, bi) => {
      if (!b.events.length) return;
      const w = barWindow(clock, beats, starts[pass] + b.startSlot, b.length, opts.beatSnap);
      if (w.start < 0 || w.end > duration) return;
      used[ri][bi]++;
      const slotSec = (w.end - w.start) / b.length;
      const from = lowerBound(times, w.start - 0.5 * slotSec);
      const to = lowerBound(times, w.end - 0.5 * slotSec);
      const heard = onsets.slice(from, to).map((o) => ({ pos: posInBar(w, o.t), strength: o.strength, chroma: o.chroma }));
      jobs.push({ riff: ri, bar: bi, heard });
    });
  });

  // 2. the onsets' constant lag against the beat grid (detector and beat-tracker latency): the
  //    strength-weighted circular mean of their offsets from the nearest slot. Only the fraction of a
  //    slot is removed, never whole slots, so it can't undo a real shift.
  let sx = 0;
  let sy = 0;
  for (const j of jobs)
    for (const h of j.heard) {
      const a = 2 * Math.PI * (h.pos - Math.round(h.pos));
      sx += h.strength * Math.cos(a);
      sy += h.strength * Math.sin(a);
    }
  const lag = sx || sy ? Math.atan2(sy, sx) / (2 * Math.PI) : 0;

  // 3. align each pass's bar, collect the matched slots per event
  const perEvent = barLists.map((bars) => bars.map((b) => b.events.map(() => [] as number[])));
  for (const j of jobs) {
    const p = parsed[j.riff];
    const b = barLists[j.riff][j.bar];
    const before = b.events.map((i) => p.events[i].slot - b.startSlot);
    const pitches = b.events.map((i) => eventPitches(song, p.events[i].notes));
    const heard = j.heard.map((h) => ({ ...h, pos: h.pos - lag }));
    const got = passSlots(alignBar(before, heard, opts, pitches), b.length);
    got.forEach((s, k) => s !== null && perEvent[j.riff][j.bar][k].push(s));
  }

  // 4. per bar: median across passes, confidence gate
  const riffs: RiffFit[] = song.riffs.map((riff, ri) => {
    const p = parsed[ri];
    const slots = p.events.map((e) => e.slot);
    const bars: BarFit[] = barLists[ri].map((b, bi) => {
      const before = b.events.map((i) => p.events[i].slot - b.startSlot);
      const passes = used[ri][bi];
      const base = { bar: b.bar, startSlot: b.startSlot, length: b.length, chord: b.chord, before, passes };
      if (!before.length) return { ...base, after: [], confidence: 1, changed: false, flagged: false };
      const ev = perEvent[ri][bi];
      const matched = ev.reduce((n, v) => n + v.length, 0);
      const confidence = passes ? matched / (before.length * passes) : 0;
      if (confidence < opts.minConfidence) return { ...base, after: [...before], confidence, changed: false, flagged: true };
      const chosen = ev.map((v, k) => (v.length ? pickSlot(v, before[k]) : null));
      const after = settleBar(before, chosen, b.length);
      const changed = after.some((s, k) => s !== before[k]);
      if (changed) b.events.forEach((e, k) => (slots[e] = b.startSlot + after[k]));
      return { ...base, after, confidence, changed, flagged: false };
    });
    return { id: riff.id, name: riff.name, bars, slots };
  });
  return { riffs, lag };
}
