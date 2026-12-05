import type { Riff } from "@/lib/song/schema";

/** One note in a tab event. `s` = string index (0 = high e), `f` = TAB fret (counted from the capo). */
export type TabNote = {
  s: number;
  f: number;
  /** Reached by sliding (`/` before the fret): no re-pick, glide from `from`. */
  slide: boolean;
  /** For slides: the fret the slide starts from (the last fret on that string, or 0). */
  from?: number;
};

/** Notes that start in the same tab column. `slot` is the 16th-note position within the riff. */
export type TabEvent = { col: number; slot: number; notes: TabNote[] };

/** A chord's stretch of the riff, in columns and in slots. */
export type RiffSegment = { name: string; col: number; startSlot: number; slots: number };

export type ParsedRiff = {
  riff: Riff;
  events: TabEvent[];
  /** Total 16th-note slots (sum of riff.slots). */
  total: number;
  /** Lowest and highest fretted (non-open) TAB fret; both 0 when every note is open. */
  minF: number;
  maxF: number;
  /** Characters per tab row. */
  width: number;
  segments: RiffSegment[];
  /** Chord name in effect at a tab column. */
  chordAt(col: number): string;
  /** Chord name in effect at a slot. */
  chordAtSlot(slot: number): string;
};

const isDigit = (ch: string | undefined) => ch !== undefined && ch >= "0" && ch <= "9";

/**
 * Port of `parse()` in catalogue/pages/play.html.
 * - A digit followed by a digit is a two-digit fret; the second digit is skipped. A digit right after a
 *   two-digit fret starts a new fret, so "1215" is 12 then 15 (one character per 16th note on the grid).
 * - `/` right before a fret marks a slide into it.
 * - Each chord's columns are spread over its slot count, rounded, and forced to strictly increase.
 */
export function parseRiff(riff: Riff): ParsedRiff {
  const byCol = new Map<number, TabNote[]>();
  riff.rows.forEach((row, s) => {
    let second = -1; // column of the last two-digit fret's second digit
    for (let c = 0; c < row.length; c++) {
      if (!isDigit(row[c])) continue;
      // second digit of a two-digit fret, or a digit glued to a one-digit fret: not its own note
      if (isDigit(row[c - 1]) && c - 1 !== second) continue;
      const text = isDigit(row[c + 1]) ? row.slice(c, c + 2) : row[c];
      if (text.length === 2) second = c + 1;
      const slide = row[c - 1] === "/";
      let notes = byCol.get(c);
      if (!notes) byCol.set(c, (notes = []));
      notes.push({ s, f: Number(text), slide });
    }
  });

  const cols = [...byCol.keys()].sort((a, b) => a - b);
  const width = riff.rows[0]?.length ?? 0;
  const slotOf = new Map<number, number>();
  const segments: RiffSegment[] = [];
  let start = 0;
  let prev = -1;
  riff.chords.forEach((chord, i) => {
    const c = chord.col;
    const last = i === riff.chords.length - 1;
    const end = last ? width - 1 : riff.chords[i + 1].col;
    const slots = riff.slots[i] ?? 0;
    segments.push({ name: chord.name, col: c, startSlot: start, slots });
    // play.html only takes c <= col < end; columns before the first chord or at/after the last
    // segment's end are folded into the first/last segment so every event gets a slot.
    for (const col of cols) {
      if (col < c && i > 0) continue;
      if (col >= end && !last) continue;
      if (slotOf.has(col)) continue;
      const span = end - c;
      let sl = start + Math.max(0, span > 0 ? Math.round(((col - c) / span) * slots) : 0);
      if (sl <= prev) sl = prev + 1;
      slotOf.set(col, sl);
      prev = sl;
    }
    start += slots;
  });

  const events: TabEvent[] = cols.map((col) => ({ col, slot: slotOf.get(col) ?? 0, notes: byCol.get(col)! }));

  const lastFret: number[] = [];
  for (const e of events) {
    for (const n of e.notes) if (n.slide) n.from = lastFret[n.s] ?? 0;
    for (const n of e.notes) lastFret[n.s] = n.f;
  }

  const fretted = events.flatMap((e) => e.notes.map((n) => n.f)).filter((f) => f > 0);
  const minF = fretted.length ? Math.min(...fretted) : 0;
  const maxF = fretted.length ? Math.max(...fretted) : 0;

  const chordAt = (col: number) => {
    let cur = riff.chords[0]?.name ?? "";
    for (const ch of riff.chords) if (ch.col <= col) cur = ch.name;
    return cur;
  };
  const chordAtSlot = (slot: number) => {
    let cur = segments[0]?.name ?? "";
    for (const seg of segments) if (seg.startSlot <= slot) cur = seg.name;
    return cur;
  };

  return { riff, events, total: start, minF, maxF, width, segments, chordAt, chordAtSlot };
}
