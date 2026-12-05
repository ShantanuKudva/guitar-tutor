// Pure: writes fitted note steps back into a song's riff rows on the strict grid (one tab character per
// 16th note), and builds the report the review screen shows. See docs/rhythm.md.
import { parseRiff, type ParsedRiff } from "@/lib/music/tab";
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
  /** Why a flagged bar was left alone. */
  reason?: "few_notes" | "not_in_record" | "no_room";
  /** For "no_room": the steps the record suggested, which couldn't be written on the grid. */
  wanted?: number[];
};

export type RhythmReport = {
  riffs: { id: string; name: string; bars: ReportBar[] }[];
  summary: { bars: number; changed: number; flagged: number; riffsChanged: number; text: string };
};

const isDigit = (ch: string | undefined) => ch !== undefined && ch >= "0" && ch <= "9";

/** True when every chord sits at first chord col + its start slot: the riff is already on the strict grid. */
function onGrid(p: ParsedRiff): boolean {
  const offset = p.riff.chords[0]?.col ?? 0;
  const ok = p.segments.every((s) => s.col === offset + s.startSlot);
  return ok && p.width - 1 >= offset + p.total && p.events.every((e) => e.col === offset + e.slot);
}

/**
 * The riff with each event moved to `slots` (riff slots, one per parseRiff event), frets unchanged.
 * Rows keep their length and chord columns when the riff is already on the strict grid; otherwise they
 * are laid out on it. Returns null when the notes don't fit (e.g. a two-digit fret runs into the next
 * note) or the result wouldn't read back the same.
 */
export function placeNotes(riff: Riff, slots: number[]): Riff | null {
  const p = parseRiff(riff);
  if (slots.length !== p.events.length) return null;
  const offset = riff.chords[0]?.col ?? 0;
  const strict = onGrid(p);
  const width = strict ? p.width : offset + p.total + 1;
  const rows: string[][] = riff.rows.map((row) =>
    strict ? [...row].map((ch) => (isDigit(ch) || ch === "/" ? "-" : ch)) : [..."-".repeat(width - 1), "|"],
  );
  const used = rows.map(() => new Array<boolean>(width).fill(false));
  const put = (s: number, col: number, ch: string) => {
    if (col < 0 || col >= width - (strict ? 0 : 1) || used[s][col]) return false;
    rows[s][col] = ch;
    used[s][col] = true;
    return true;
  };
  for (let i = 0; i < p.events.length; i++) {
    const col = offset + slots[i];
    for (const n of p.events[i].notes) {
      if (n.slide && !put(n.s, col - 1, "/")) return null;
      const text = String(n.f);
      for (let k = 0; k < text.length; k++) if (!put(n.s, col + k, text[k])) return null;
    }
  }
  const out: Riff = {
    ...riff,
    rows: rows.map((r) => r.join("")),
    chords: strict ? riff.chords : riff.chords.map((c, k) => ({ ...c, col: offset + p.segments[k].startSlot })),
  };
  // read it back: same notes, at the wanted slots
  const q = parseRiff(out);
  if (q.events.length !== p.events.length) return null;
  const same = q.events.every((e, i) => {
    const want = p.events[i];
    if (e.slot !== slots[i] || e.notes.length !== want.notes.length) return false;
    const key = (n: { s: number; f: number; slide: boolean }) => `${n.s}:${n.f}:${n.slide}`;
    const a = e.notes.map(key).sort();
    const b = want.notes.map(key).sort();
    return a.every((x, k) => x === b[k]);
  });
  return same ? out : null;
}

/** Applies a riff's fitted bars one at a time, keeping each only if the riff can still be written. */
function applyRiff(riff: Riff, fit: RiffFit): { riff: Riff; bars: ReportBar[] } {
  const p = parseRiff(riff);
  const slots = p.events.map((e) => e.slot);
  let current = riff;
  const bars: ReportBar[] = fit.bars.map((b: BarFit) => {
    const base: ReportBar = { bar: b.bar, chord: b.chord, before: b.before, after: b.after, confidence: b.confidence, changed: b.changed, flagged: b.flagged };
    if (b.flagged) return { ...base, reason: b.passes ? "few_notes" : "not_in_record" };
    if (!b.changed) return base;
    const idx = p.events.flatMap((e, i) => (e.slot >= b.startSlot && e.slot < b.startSlot + b.length ? [i] : []));
    const trial = [...slots];
    idx.forEach((ev, k) => (trial[ev] = b.startSlot + b.after[k]));
    let placed = placeNotes(riff, trial);
    if (placed) {
      trial.forEach((s, i) => (slots[i] = s));
      current = placed;
      return base;
    }
    // Two notes on one string in neighbouring 16ths would read as a two-digit fret. Move the notes one
    // at a time instead, keeping each move that can still be written.
    const got = [...b.before];
    const order = idx.map((_, k) => k);
    for (let round = 0; round < 4; round++) {
      // alternate directions so a note can move once its neighbour has made room
      for (const k of round % 2 ? [...order].reverse() : order) {
        const want = b.after[k];
        if (want === got[k] || (k > 0 && want <= got[k - 1]) || (k < got.length - 1 && want >= got[k + 1])) continue;
        const t = [...slots];
        t[idx[k]] = b.startSlot + want;
        const ok = placeNotes(riff, t);
        if (!ok) continue;
        slots[idx[k]] = t[idx[k]];
        got[k] = want;
        placed = ok;
      }
    }
    if (!placed) return { ...base, after: b.before, changed: false, flagged: true, reason: "no_room", wanted: b.after };
    current = placed;
    return { ...base, after: got, changed: got.some((s, k) => s !== b.before[k]) };
  });
  return { riff: current, bars };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function summaryText(changed: number, bars: number, riffsChanged: number, flagged: number): string {
  const head = changed
    ? `Moved notes in ${changed} of ${plural(bars, "bar")}, across ${plural(riffsChanged, "riff")}.`
    : `No changes needed in ${plural(bars, "bar")}.`;
  const tail = flagged ? ` ${plural(flagged, "bar was", "bars were")} left as written. Check ${flagged === 1 ? "it" : "them"} by ear.` : "";
  return head + tail;
}

/** A copy of the song with each riff's fitted bars written in, and the report. Chords, slots and frets stay the same. */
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
