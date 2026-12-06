// Pure: "Fit structure to recording". Measures how many bars the record plays between each pair of synced
// line starts, compares that with the sheet, and proposes a song with whole bars removed or repeated so its
// bar structure matches the record. No I/O, so it is unit-tested with synthetic songs. See docs/structure.md.
import { buildSyncTiming, segmentStats, timelineLines, usableTaps, type SongSync, type TimelineLine } from "@/lib/music/sync";
import { chordSpans, validateSong, type Line, type LineChord, type Note, type Riff, type Song } from "@/lib/song/schema";

export const BAR = 16;

export type StructureOptions = {
  /** A record length whose distance from a whole bar is at least this (0.3 → fraction 0.3–0.7) is ambiguous. */
  ambiguous: number;
  /** Segments whose synced lines were matched below this in Auto-sync are left alone. */
  minLineConfidence: number;
};

export const DEFAULT_STRUCTURE: StructureOptions = { ambiguous: 0.3, minLineConfidence: 0.6 };

/** How well Auto-sync matched a line's words (0..1), from its drift report. */
export type LineConfidence = { section: number; line: number; confidence: number };

export type StructureInput = {
  song: Song;
  sync: SongSync;
  /** Beat times in the record (seconds). Optional; used to pick between near counts. */
  beats?: number[];
  /** Per-line word-match confidence from Auto-sync. Lines not listed count as fully matched. */
  lineConfidence?: LineConfidence[];
};

/** One stretch of the record between two synced line starts (or the last line start and the end). */
export type Segment = {
  /** Absolute slots on the sheet. */
  from: number;
  to: number;
  /** Seconds on the record. */
  start: number;
  end: number;
  /** The synced line the segment starts on. */
  line: TimelineLine;
  /** Timeline lines whose start falls in the segment, in order (the first is `line`). */
  lines: TimelineLine[];
  kind: "intro" | "body" | "end";
  sheetBars: number;
  /** The record's length in bars at its overall tempo (unrounded). */
  recordBarsExact: number;
  /** The same from the beat grid, when beats were given. */
  beatBars?: number;
  /** Whole bars to add (positive) or remove (negative). */
  delta: number;
  /** Distance of the chosen estimate from a whole number of bars, 0..0.5. */
  fraction: number;
  /** min(line confidence of the two synced lines). */
  lineConfidence: number;
};

export type SegmentAction = "match" | "add" | "remove" | "flagged";

export type StructureReportLine = {
  section: number;
  line: number;
  sectionName: string;
  /** First four words of the line (or "Instrumental"). */
  preview: string;
  sheetBars: number;
  recordBars: number;
  recordBarsExact: number;
  /** "match", "add", "remove", or "flagged" when an edit was wanted but left alone. */
  action: SegmentAction;
  /** "removed 1 bar of G", "added 1 bar of Am", "matches", or why it was left alone. */
  actionText: string;
  /** 0..1. */
  confidence: number;
  flagged: boolean;
  /** Why a flagged line was left alone, for people. */
  reason?: string;
  /** Riff ids written for this change (a per-pass variant like "chorus@9", or the riff itself). */
  riffs?: string[];
};

export type StructureSummary = {
  lines: number;
  /** Lines whose bars already matched the record. */
  matchedBefore: number;
  /** Lines whose bars match after the plan. */
  matchedAfter: number;
  added: number;
  removed: number;
  flagged: number;
  text: string;
};

export type StructureReport = { overall: number; lines: StructureReportLine[]; summary: StructureSummary };

// ---------- measuring ----------

const median = (v: number[]) => {
  const x = [...v].sort((a, b) => a - b);
  const m = Math.floor(x.length / 2);
  return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2;
};

/** First `n` words of a lyric. */
export const previewOf = (lyric: string, n = 4) => lyric.trim().split(/\s+/).filter(Boolean).slice(0, n).join(" ");

/**
 * Bars between two record times counted on the beat grid: beats in [start, end) (each nudged back by a
 * fifth of a beat, so a beat right on `end` belongs to the next segment) over the beats per bar. The beat
 * tracker may count eighths, so beats per bar is the bar length over the median beat gap, rounded.
 */
export function beatBarsBetween(beats: number[], start: number, end: number, barSec: number): number | undefined {
  if (beats.length < 8) return undefined;
  const gaps = beats.slice(1).map((b, i) => b - beats[i]).filter((g) => g > 0);
  if (!gaps.length) return undefined;
  const period = median(gaps);
  const perBar = Math.round(barSec / period);
  if (perBar < 1) return undefined;
  const eps = period / 5;
  const first = beats[0];
  const last = beats[beats.length - 1];
  // outside the tracked beats there is nothing to count
  if (start < first - period || end > last + period) return undefined;
  const n = beats.filter((t) => t >= start - eps && t < end - eps).length;
  return n / perBar;
}

/**
 * Every stretch of the record between consecutive synced line starts, with the sheet's bars and the
 * record's bars at its overall tempo (bars = seconds / (16 × slot seconds × overall)).
 */
export function measureSegments(input: StructureInput): { overall: number; barSec: number; segments: Segment[] } {
  const { song, sync, beats } = input;
  const timing = buildSyncTiming(song, sync);
  const barSec = BAR * timing.slotSec * timing.overall;
  const taps = usableTaps(song, sync);
  const all = timelineLines(song);
  const conf = new Map((input.lineConfidence ?? []).map((c) => [`${c.section}:${c.line}`, c.confidence]));
  const confOf = (tl: TimelineLine) => conf.get(`${tl.section}:${tl.line}`) ?? 1;

  const points: { slot: number; sec: number; tl: TimelineLine }[] = taps.map((t) => ({ slot: t.tl.from, sec: t.start, tl: t.tl }));
  const last = taps[taps.length - 1];
  let hasEnd = false;
  if (last && sync.end !== undefined && last.index === all.length - 1 && last.tl.to > last.tl.from && sync.end > last.start) {
    points.push({ slot: last.tl.to, sec: sync.end, tl: last.tl });
    hasEnd = true;
  }

  const segments: Segment[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const p = points[i];
    const q = points[i + 1];
    const isEnd = hasEnd && i + 1 === points.length - 1;
    const sheetBars = (q.slot - p.slot) / BAR;
    const recordBarsExact = (q.sec - p.sec) / barSec;
    const beatBars = beats ? beatBarsBetween(beats, p.sec, q.sec, barSec) : undefined;
    // the time-based count, unless the beat grid gives a clearly whole count close to it
    let est = recordBarsExact;
    if (beatBars !== undefined && Math.abs(beatBars - recordBarsExact) < 0.5) {
      const dt = Math.abs(recordBarsExact - Math.round(recordBarsExact));
      const db = Math.abs(beatBars - Math.round(beatBars));
      if (db + 0.05 < dt) est = beatBars;
    }
    const d = est - sheetBars;
    const delta = Math.round(d);
    const lines = all.filter((l) => l.from >= p.slot && l.from < q.slot);
    segments.push({
      from: p.slot,
      to: q.slot,
      start: p.sec,
      end: q.sec,
      line: p.tl,
      lines: lines.length ? lines : [p.tl],
      kind: i === 0 && !p.tl.ref.lyric.trim() ? "intro" : isEnd ? "end" : "body",
      sheetBars,
      recordBarsExact,
      ...(beatBars !== undefined ? { beatBars } : {}),
      delta,
      fraction: Math.abs(d - delta),
      lineConfidence: Math.min(confOf(p.tl), isEnd ? 1 : confOf(q.tl)),
    });
  }
  return { overall: timing.overall, barSec, segments };
}

// ---------- editing riffs ----------

/** An edit to one pass's riff, in the original riff's slots. */
export type PassOp = { kind: "remove"; from: number; to: number } | { kind: "insert"; at: number; from: number; to: number };

/** Where a chord of an edited riff came from: the original riff's chord index, and whether it's a copy. */
export type ChordOrigin = { origin: number; copy: boolean };

/** The original slot `s` in the edited riff: minus the removed slots before it, plus the copies inserted at or before it. */
export function mapSlot(ops: PassOp[], s: number): number {
  let out = s;
  for (const op of ops) {
    if (op.kind === "remove") out -= Math.max(0, Math.min(op.to, s) - op.from);
    else if (op.at <= s) out += op.to - op.from;
  }
  return out;
}

/**
 * The riff with `ops` applied: removed stretches dropped, copies of earlier stretches inserted. Notes are
 * copied exactly (never invented); a tie with nothing before it on its string loses the tie. A copy that
 * starts on the chord already playing doesn't repeat the chord name. Also returns each chord's origin.
 */
export function editRiff(riff: Riff, ops: PassOp[]): { riff: Riff; origins: ChordOrigin[] } {
  const spans = chordSpans(riff);
  const removes = ops.filter((o): o is Extract<PassOp, { kind: "remove" }> => o.kind === "remove");
  const inserts = ops.filter((o): o is Extract<PassOp, { kind: "insert" }> => o.kind === "insert");
  const bounds = [...new Set([0, riff.length, ...removes.flatMap((r) => [r.from, r.to]), ...inserts.map((i) => i.at)])]
    .filter((b) => b >= 0 && b <= riff.length)
    .sort((a, b) => a - b);
  const pieces: { from: number; to: number; copy: boolean }[] = [];
  bounds.forEach((b, i) => {
    for (const ins of inserts) if (ins.at === b) pieces.push({ from: ins.from, to: ins.to, copy: true });
    const next = bounds[i + 1];
    if (next !== undefined && !removes.some((r) => r.from <= b && next <= r.to)) pieces.push({ from: b, to: next, copy: false });
  });

  const chords: { name: string; slot: number }[] = [];
  const origins: ChordOrigin[] = [];
  const notes: Note[] = [];
  let pos = 0;
  for (const piece of pieces) {
    if (piece.to <= piece.from) continue;
    const k = spans.findIndex((s) => s.start <= piece.from && piece.from < s.end);
    if (k >= 0) {
      const startsHere = spans[k].start === piece.from;
      const prev = chords[chords.length - 1]?.name;
      if (prev === undefined || prev !== spans[k].name || (startsHere && !piece.copy)) {
        chords.push({ name: spans[k].name, slot: pos });
        origins.push({ origin: k, copy: piece.copy });
      }
      for (let j = k + 1; j < spans.length && spans[j].start < piece.to; j++) {
        chords.push({ name: spans[j].name, slot: pos + spans[j].start - piece.from });
        origins.push({ origin: j, copy: piece.copy });
      }
    }
    for (const n of riff.notes) if (n.slot >= piece.from && n.slot < piece.to) notes.push({ ...n, slot: pos + n.slot - piece.from });
    pos += piece.to - piece.from;
  }
  notes.sort((a, b) => a.slot - b.slot || a.string - b.string);
  const seen = new Set<number>();
  const clean = notes.map((n) => {
    const out = n.tie && !seen.has(n.string) ? (({ tie: _t, ...rest }) => (void _t, rest))(n) : n;
    seen.add(n.string);
    return out;
  });
  return { riff: { ...riff, length: pos, chords, notes: clean }, origins };
}

/** The riff's chord spans overlapping [from, to), with their chord index. */
function spansIn(riff: Riff, from: number, to: number) {
  return chordSpans(riff)
    .map((s, k) => ({ ...s, k }))
    .filter((s) => s.start < to && s.end > from);
}

/**
 * Which lyric chord belongs to which riff chord of a line: the lyric lists the riff's chords inside the line
 * in order, maybe without one carried over from the line before. Map from chord index → lyric chord, or
 * null when the lyric's chords don't follow the riff.
 */
export function lyricChordMap(riff: Riff, line: Line): Map<number, LineChord> | null {
  const spans = spansIn(riff, line.fromSlot, line.toSlot);
  const names = line.chords.map((c) => c.name);
  const same = (s: typeof spans) => s.length === names.length && s.every((x, i) => x.name === names[i]);
  let use: typeof spans | null = null;
  if (same(spans)) use = spans;
  else if (spans.length && spans[0].start < line.fromSlot && same(spans.slice(1))) use = spans.slice(1);
  if (!use) return null;
  return new Map(use.map((s, i) => [s.k, line.chords[i]]));
}

/** The line's chords for the edited riff: kept lyric chords stay where they were; a copied chord sits with the next one. */
function remapLineChords(oldRiff: Riff, line: Line, newRiff: Riff, origins: ChordOrigin[], from: number, to: number): LineChord[] {
  const map = lyricChordMap(oldRiff, line);
  if (!map) return line.chords;
  const oldSpans = spansIn(oldRiff, line.fromSlot, line.toSlot);
  const carriedBefore = oldSpans.length > 0 && oldSpans[0].start < line.fromSlot && !map.has(oldSpans[0].k);
  const spans = spansIn(newRiff, from, to);
  const out: LineChord[] = [];
  spans.forEach((s, i) => {
    if (i === 0 && s.start < from && carriedBefore) return;
    const o = origins[s.k];
    const kept = o && !o.copy ? map.get(o.origin) : undefined;
    if (kept) out.push(kept);
    else if (o?.copy) {
      // sits with the next kept lyric chord, or at the end of the lyric
      const later = spans.slice(i + 1).map((x) => origins[x.k]).find((x) => x && !x.copy && map.has(x.origin));
      out.push({ name: s.name, pos: later ? map.get(later.origin)!.pos : line.lyric.length });
    } else out.push({ name: s.name, pos: 0 });
  });
  return out;
}

/**
 * The song with each pass's edits applied. A riff played on one pass is edited in place; a riff shared by
 * several passes gets a per-pass variant (id "<riff>@<pass>") for each edited pass, and that pass and its
 * lines point at it. Lines keep their lyrics; their slots and chords follow the edit.
 */
export function applyPassOps(song: Song, passOps: Map<number, PassOp[]>): { song: Song; riffIds: Map<number, string> } {
  const uses = new Map<string, number>();
  for (const a of song.arrangement) uses.set(a.riffId, (uses.get(a.riffId) ?? 0) + 1);
  const riffs = song.riffs.map((r) => ({ ...r }));
  const arrangement = song.arrangement.map((a) => ({ ...a }));
  const edited = new Map<number, { old: Riff; riff: Riff; origins: ChordOrigin[]; ops: PassOp[] }>();
  const riffIds = new Map<number, string>();
  const ids = new Set(riffs.map((r) => r.id));

  for (const [pass, ops] of [...passOps].sort((a, b) => a[0] - b[0])) {
    if (!ops.length) continue;
    const entry = arrangement[pass];
    const old = song.riffs.find((r) => r.id === entry?.riffId);
    if (!entry || !old) continue;
    const { riff, origins } = editRiff(old, ops);
    if ((uses.get(old.id) ?? 0) <= 1) {
      riffs[riffs.findIndex((r) => r.id === old.id)] = riff;
      edited.set(pass, { old, riff, origins, ops });
      riffIds.set(pass, old.id);
    } else {
      let id = `${old.id}@${pass}`;
      for (let n = 2; ids.has(id); n++) id = `${old.id}@${pass}-${n}`;
      ids.add(id);
      const variant = { ...riff, id, name: `${old.name} (pass ${pass + 1})` };
      // after the original riff and any variants of it made already
      let at = riffs.findIndex((r) => r.id === old.id);
      while (at + 1 < riffs.length && riffs[at + 1].id.startsWith(`${old.id}@`)) at++;
      riffs.splice(at + 1, 0, variant);
      entry.riffId = id;
      edited.set(pass, { old, riff: variant, origins, ops });
      riffIds.set(pass, id);
    }
  }

  const sections = song.sections.map((sec) => ({
    ...sec,
    lines: sec.lines.map((line) => {
      const e = edited.get(line.pass);
      if (!e) return line;
      const fromSlot = mapSlot(e.ops, line.fromSlot);
      const toSlot = mapSlot(e.ops, line.toSlot);
      return { ...line, riffId: e.riff.id, fromSlot, toSlot, chords: remapLineChords(e.old, line, e.riff, e.origins, fromSlot, toSlot) };
    }),
  }));
  return { song: { ...song, riffs, arrangement, sections }, riffIds };
}

// ---------- planning ----------

/** Absolute slot range → one riff range per pass it touches. */
function passRanges(passStart: number[], total: number, from: number, to: number): { pass: number; from: number; to: number }[] {
  const out: { pass: number; from: number; to: number }[] = [];
  passStart.forEach((p0, pass) => {
    const p1 = pass + 1 < passStart.length ? passStart[pass + 1] : total;
    const a = Math.max(from, p0);
    const b = Math.min(to, p1);
    if (b > a) out.push({ pass, from: a - p0, to: b - p0 });
  });
  return out;
}

/** "G", "Am G": the chords playing over [from, to) of a riff, without repeats in a row. */
function chordsOver(riff: Riff, from: number, to: number): string[] {
  const out: string[] = [];
  for (const s of spansIn(riff, from, to)) if (out[out.length - 1] !== s.name) out.push(s.name);
  return out;
}

const bars = (n: number) => `${n} bar${n === 1 ? "" : "s"}`;

/** "removed 1 bar of G", "added 2 bars of Am", "removed 2 bars: F G Am" */
export function actionText(kind: "add" | "remove", n: number, chords: string[]): string {
  const verb = kind === "add" ? "added" : "removed";
  if (chords.length === 1) return `${verb} ${bars(n)} of ${chords[0]}`;
  return `${verb} ${bars(n)}${chords.length ? `: ${chords.join(" ")}` : ""}`;
}

const wordStarts = (lyric: string) => [...lyric.matchAll(/\S+/g)].map((m) => m.index ?? 0);

/**
 * Which bar of a line to repeat, `n` times: the chord whose words are most crowded (words under it in the
 * lyric per bar it gets) takes the next bar, one bar at a time. With no words to go by, the line's first
 * chord. The bar repeated is the line's bar (counted from fromSlot) holding that chord's last slot.
 * Returns riff slot ranges [from, to) to copy, one per added bar, or null when the line is shorter than a bar.
 */
export function barsToRepeat(riff: Riff, line: Line, n: number): { from: number; to: number; chord: string }[] | null {
  if (line.toSlot - line.fromSlot < BAR) return null;
  const spans = spansIn(riff, line.fromSlot, line.toSlot).map((s) => ({ ...s, start: Math.max(s.start, line.fromSlot), end: Math.min(s.end, line.toSlot) }));
  if (!spans.length) return null;
  const words = new Array(spans.length).fill(0);
  const map = lyricChordMap(riff, line);
  if (map && line.lyric.trim()) {
    const lyricChords = spans.map((s) => map.get(s.k)).map((c, i) => ({ i, pos: c?.pos }));
    const placed = lyricChords.filter((c): c is { i: number; pos: number } => c.pos !== undefined).sort((a, b) => a.pos - b.pos);
    for (const w of wordStarts(line.lyric)) {
      let owner = -1;
      for (const c of placed) if (c.pos <= w) owner = c.i;
      if (owner >= 0) words[owner]++;
    }
  }
  const len = spans.map((s) => (s.end - s.start) / BAR);
  const out: { from: number; to: number; chord: string }[] = [];
  const nBars = Math.floor((line.toSlot - line.fromSlot) / BAR);
  for (let t = 0; t < n; t++) {
    let best = 0;
    if (words.some((w) => w > 0)) {
      for (let i = 1; i < spans.length; i++) if (words[i] / len[i] > words[best] / len[best] + 1e-9) best = i;
    }
    const lastSlot = spans[best].end - 1;
    const k = Math.min(nBars - 1, Math.floor((lastSlot - line.fromSlot) / BAR));
    const from = line.fromSlot + k * BAR;
    out.push({ from, to: from + BAR, chord: spans[best].name });
    len[best] += 1;
  }
  return out;
}

/** Strict validation problems of a song, as a set (to tell new problems from ones the song already had). */
function strictErrors(song: Song): Set<string> {
  const r = validateSong(song, { strict: true });
  // The import rule "about one bar per 8 sung words" only stops Claude squeezing lines while importing.
  // Here the record is the measure of how long a line lasts, so that rule doesn't block a fit.
  return new Set(r.ok ? [] : r.errors.filter((e) => !/a lyric line of \d+ words gets only/.test(e)));
}

export type StructurePlan = { song: Song; report: StructureReport; segments: Segment[] };

/**
 * The proposed song and its report. Each segment whose record length is clearly a different whole number of
 * bars from the sheet gets whole bars removed from the end of its lines (from the start for the intro before
 * the first sung line) or a bar repeated (see barsToRepeat). Ambiguous lengths, poorly matched lines and
 * edits that would break the song's strict checks are left alone and flagged.
 */
export function planStructure(input: StructureInput, options: Partial<StructureOptions> = {}): StructurePlan {
  const opts = { ...DEFAULT_STRUCTURE, ...options };
  const { song } = input;
  const { overall, segments } = measureSegments(input);
  const timing = buildSyncTiming(song, input.sync);
  const before = strictErrors(song);
  const passOps = new Map<number, PassOp[]>();
  const lines: StructureReportLine[] = [];
  const riffOf = (pass: number) => song.riffs.find((r) => r.id === song.arrangement[pass]?.riffId);

  // two ambiguous neighbours that add up to the sheet: the synced start between them is off, not the bars
  const pairedWith = (i: number): number | null => {
    for (const j of [i - 1, i + 1]) {
      const o = segments[j];
      if (!o || o.fraction < opts.ambiguous) continue;
      const sum = segments[i].recordBarsExact + o.recordBarsExact;
      if (Math.abs(sum - Math.round(sum)) < 0.15 && Math.round(sum) === Math.round(segments[i].sheetBars + o.sheetBars)) return j;
    }
    return null;
  };

  segments.forEach((seg, si) => {
    const sec = song.sections[seg.line.section];
    const base = {
      section: seg.line.section,
      line: seg.line.line,
      sectionName: sec?.name ?? "",
      preview: previewOf(seg.line.ref.lyric) || "Instrumental",
      sheetBars: +seg.sheetBars.toFixed(2),
      recordBars: +(seg.sheetBars + seg.delta).toFixed(2),
      recordBarsExact: +seg.recordBarsExact.toFixed(2),
    };
    const fracConf = Math.max(0, 1 - 2 * seg.fraction);
    const confidence = +Math.min(fracConf, seg.lineConfidence).toFixed(2);
    const flag = (reason: string): StructureReportLine => ({ ...base, action: "flagged", actionText: "left as written", confidence, flagged: true, reason });

    if (seg.fraction >= opts.ambiguous) {
      const j = pairedWith(si);
      if (j !== null) {
        const which = j > si ? "the next line's" : "this line's";
        lines.push(flag(`This line and the ${j > si ? "next" : "one before"} together match the record, so ${which} start in the sync looks off. Fix it on the Sync screen.`));
      } else lines.push(flag(`The record plays about ${seg.recordBarsExact.toFixed(1)} bars here, too close to halfway to tell. Check by ear.`));
      return;
    }
    if (seg.delta === 0) {
      lines.push({ ...base, action: "match", actionText: "matches", confidence, flagged: false });
      return;
    }
    if (seg.lineConfidence < opts.minLineConfidence) {
      lines.push(flag(`Only ${Math.round(seg.lineConfidence * 100)}% of this line's words were found in the record, so its start may be off. Re-sync, then try again.`));
      return;
    }
    if (seg.delta < 0 && seg.kind === "end") {
      lines.push(flag("The record's end is where the singing stops, so the last line's ringing bars are kept."));
      return;
    }

    // the new ops for this segment, per pass
    const ops: { pass: number; op: PassOp }[] = [];
    let text = "";
    if (seg.delta < 0) {
      const n = -seg.delta;
      const [from, to] = seg.kind === "intro" ? [seg.from, seg.from + n * BAR] : [seg.to - n * BAR, seg.to];
      if (from < seg.from) {
        lines.push(flag("The record has fewer bars here than the line's own length allows."));
        return;
      }
      const ranges = passRanges(timing.passStart, timing.total, from, to);
      if (ranges.some((r) => r.from % 4 || r.to % 4)) {
        lines.push(flag("This line doesn't start on a beat, so whole bars can't be taken out cleanly."));
        return;
      }
      const names = ranges.flatMap((r) => chordsOver(riffOf(r.pass)!, r.from, r.to));
      text = actionText("remove", n, names.filter((x, i) => names[i - 1] !== x));
      for (const r of ranges) ops.push({ pass: r.pass, op: { kind: "remove", from: r.from, to: r.to } });
    } else {
      const target = seg.lines.find((l) => l.ref.lyric.trim()) ?? seg.line;
      const riff = riffOf(target.ref.pass);
      const picks = riff ? barsToRepeat(riff, target.ref, seg.delta) : null;
      if (!riff || !picks) {
        lines.push(flag("This line is shorter than a bar, so there's no bar to repeat."));
        return;
      }
      const names = [...new Set(picks.map((p) => p.chord))];
      text = names.length === 1 ? actionText("add", seg.delta, names) : `added ${bars(seg.delta)}: ${picks.map((p) => p.chord).join(", ")}`;
      for (const p of picks) ops.push({ pass: target.ref.pass, op: { kind: "insert", at: p.to, from: p.from, to: p.to } });
    }

    const trial = new Map([...passOps].map(([k, v]) => [k, [...v]]));
    for (const { pass, op } of ops) trial.set(pass, [...(trial.get(pass) ?? []), op]);
    const candidate = applyPassOps(song, trial);
    const fresh = [...strictErrors(candidate.song)].filter((e) => !before.has(e));
    if (fresh.length) {
      lines.push(flag(/gets only/.test(fresh[0]) ? "Taking bars out would leave the line too short for its words." : "This change wouldn't make a valid song, so it was left alone."));
      return;
    }
    for (const [k, v] of trial) passOps.set(k, v);
    lines.push({
      ...base,
      action: seg.delta > 0 ? "add" : "remove",
      actionText: text,
      confidence,
      flagged: false,
      riffs: [...new Set(ops.map((o) => candidate.riffIds.get(o.pass)!))],
    });
  });

  const next = passOps.size ? applyPassOps(song, passOps).song : song;
  const added = lines.filter((l) => l.action === "add").reduce((s, l) => s + (l.recordBars - l.sheetBars), 0);
  const removed = lines.filter((l) => l.action === "remove").reduce((s, l) => s + (l.sheetBars - l.recordBars), 0);
  const matchedBefore = lines.filter((l) => l.action === "match").length;
  const flagged = lines.filter((l) => l.flagged).length;
  const summary: StructureSummary = {
    lines: lines.length,
    matchedBefore,
    matchedAfter: lines.length - flagged,
    added: Math.round(added),
    removed: Math.round(removed),
    flagged,
    text: "",
  };
  summary.text = structureSummaryText(summary);
  return { song: next, report: { overall, lines, summary }, segments };
}

/** "Matched 23 of 25 lines to the record: added 2 bars, removed 7. 2 lines were left as written: check them by ear." */
export function structureSummaryText(s: Omit<StructureSummary, "text">): string {
  if (!s.lines) return "There were no synced lines to measure.";
  const edits = s.added || s.removed;
  const parts = [`Matched ${s.matchedAfter} of ${s.lines} lines to the record`];
  if (edits) {
    const what = [s.added ? `added ${bars(s.added)}` : "", s.removed ? `removed ${bars(s.removed)}` : ""].filter(Boolean).join(", ");
    parts[0] += `: ${what}.`;
  } else parts[0] += s.flagged ? ". Nothing to change." : ". The bars already match.";
  if (s.flagged) parts.push(`${s.flagged === 1 ? "1 line was" : `${s.flagged} lines were`} left as written: check ${s.flagged === 1 ? "it" : "them"} by ear.`);
  return parts.join(" ");
}

// ---------- playback check ----------

export type TimingTotals = { cutSec: number; holdSec: number; cutSegments: number; holdSegments: number };

/**
 * How much synced playback has to cope: seconds of tab cut off segment ends (record shorter) and seconds of
 * silence held before the next line (record longer), plus how many segments need each. Counts only cuts and
 * holds over a quarter of a beat, which nobody hears as broken.
 */
export function timingTotals(song: Song, sync: SongSync | null | undefined): TimingTotals {
  const timing = buildSyncTiming(song, sync);
  const quarterBeat = timing.slotSec;
  let cutSec = 0;
  let holdSec = 0;
  let cutSegments = 0;
  let holdSegments = 0;
  for (const s of segmentStats(timing)) {
    const cut = s.cutSlots * timing.slotSec * s.factor;
    cutSec += cut;
    holdSec += s.hold;
    if (cut > quarterBeat) cutSegments++;
    if (s.hold > quarterBeat) holdSegments++;
  }
  // a skipped part of the intro is a cut too
  if (timing.skipBefore > 0) {
    cutSec += timing.skipBefore * timing.slotSec * timing.overall;
    cutSegments++;
  }
  return { cutSec: +cutSec.toFixed(2), holdSec: +holdSec.toFixed(2), cutSegments, holdSegments };
}
