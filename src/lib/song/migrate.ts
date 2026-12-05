/*
 * song.json format migration. Version 1 stored each riff as six ASCII tab rows plus chord columns and
 * per-chord slot counts; version 2 stores the notes as data ({ slot, string, fret }). migrateSong()
 * converts v1 to v2 with the exact parser v1 songs were played with (parseRiffV1, the old parseRiff), so
 * an old song plays the same notes on the same slots after migration.
 *
 * No runtime import of schema.ts here: SongSchema runs migrateSong() as a preprocess step.
 */

/** A v1 riff: tab rows, high e first; chord columns; 16th-note slots per chord. */
export type RiffV1 = {
  id: string;
  name: string;
  rows: string[];
  chords: { name: string; col: number }[];
  slots: number[];
};

/** A v2 note, as stored in song.json. */
export type NoteV2 = {
  slot: number;
  string: number;
  fret: number;
  slide?: { from: number };
  tie?: boolean;
  mute?: boolean;
};

export type RiffV2 = {
  id: string;
  name: string;
  length: number;
  chords: { name: string; slot: number }[];
  notes: NoteV2[];
};

/** One note of a v1 event: string, fret, slide (and the fret the slide starts from). */
export type NoteV1 = { s: number; f: number; slide: boolean; from?: number };
export type EventV1 = { col: number; slot: number; notes: NoteV1[] };

const isDigit = (ch: string | undefined) => ch !== undefined && ch >= "0" && ch <= "9";

/**
 * The v1 tab parser, unchanged (it was parseRiff in src/lib/music/tab.ts, a port of `parse()` in
 * catalogue/pages/play.html). Kept only for migration and its tests.
 * - A digit followed by a digit is a two-digit fret; the second digit is skipped. A digit right after a
 *   two-digit fret starts a new fret, so "1215" is 12 then 15.
 * - `/` right before a fret marks a slide into it; it starts from the last fret on that string, or 0.
 * - Each chord's columns are spread over its slot count, rounded, and forced to strictly increase.
 */
export function parseRiffV1(riff: RiffV1): { events: EventV1[]; total: number } {
  const byCol = new Map<number, NoteV1[]>();
  riff.rows.forEach((row, s) => {
    let second = -1; // column of the last two-digit fret's second digit
    for (let c = 0; c < row.length; c++) {
      if (!isDigit(row[c])) continue;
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
  let start = 0;
  let prev = -1;
  riff.chords.forEach((chord, i) => {
    const c = chord.col;
    const last = i === riff.chords.length - 1;
    const end = last ? width - 1 : riff.chords[i + 1].col;
    const slots = riff.slots[i] ?? 0;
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

  const events: EventV1[] = cols.map((col) => ({ col, slot: slotOf.get(col) ?? 0, notes: byCol.get(col)! }));
  const lastFret: number[] = [];
  for (const e of events) {
    for (const n of e.notes) if (n.slide) n.from = lastFret[n.s] ?? 0;
    for (const n of e.notes) lastFret[n.s] = n.f;
  }
  return { events, total: start };
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

/** True for a riff object in the v1 shape (tab rows, no notes). */
export function isRiffV1(r: unknown): r is RiffV1 {
  return isObj(r) && Array.isArray(r.rows) && !Array.isArray(r.notes);
}

/** Converts one v1 riff to v2. Notes keep the slots parseRiffV1 gives them. */
export function migrateRiff(riff: RiffV1): RiffV2 {
  const rows = riff.rows.map((r) => (typeof r === "string" ? r : ""));
  const chords = Array.isArray(riff.chords) ? riff.chords : [];
  const slotCounts = Array.isArray(riff.slots) ? riff.slots : [];
  const { events, total } = parseRiffV1({ ...riff, rows, chords, slots: slotCounts });
  const notes: NoteV2[] = events
    .flatMap((e) =>
      e.notes.map((n) => ({ slot: e.slot, string: n.s, fret: n.f, ...(n.slide ? { slide: { from: n.from ?? 0 } } : {}) })),
    )
    .sort((a, b) => a.slot - b.slot || a.string - b.string);
  let at = 0;
  const outChords = chords.map((c, k) => {
    const slot = at;
    at += slotCounts[k] ?? 0;
    return { name: c.name, slot };
  });
  return { id: riff.id, name: riff.name, length: total, chords: outChords, notes };
}

/**
 * Converts a v1 song (riffs with rows/chords{col}/slots) to v2 and sets formatVersion: 2. Riffs already in
 * the v2 shape are left alone, so it is safe to call on anything; non-objects come back unchanged.
 */
export function migrateSong<T = unknown>(raw: T): T {
  if (!isObj(raw)) return raw;
  const riffs = Array.isArray(raw.riffs) ? raw.riffs : null;
  const needs = riffs?.some(isRiffV1) ?? false;
  if (!needs && raw.formatVersion === 2) return raw;
  const out: Record<string, unknown> = { formatVersion: 2, ...raw };
  if (riffs && needs) out.riffs = riffs.map((r) => (isRiffV1(r) ? migrateRiff(r) : r));
  if (needs || out.formatVersion === undefined || out.formatVersion === 1) out.formatVersion = 2;
  return out as T;
}
