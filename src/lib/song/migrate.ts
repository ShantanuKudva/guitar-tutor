/*
 * song.json format migration.
 * - Version 1 stored each riff as six ASCII tab rows plus chord columns and per-chord slot counts.
 * - Version 2 stores the notes as data ({ slot, string, fret }) on 16th-note slots, always in 4/4.
 * - Version 3 keeps the same shape, but `slot`, `length`, chord slots and line ranges are ticks, 24 to a
 *   quarter note, and the song has a time signature (meta.timeSignature, default 4/4; riffs may override it).
 *
 * migrateSong() converts v1 to v2 with the exact parser v1 songs were played with (parseRiffV1, the old
 * parseRiff), then v2 to v3 by multiplying every slot by 6 in 4/4. A 16th-note slot lasted 60 / bpm / 4
 * seconds and a tick lasts 60 / bpm / 24, so every note starts at exactly the same time after migration.
 *
 * No runtime import of schema.ts here: SongSchema runs migrateSong() as a preprocess step.
 */

/** Ticks per v2 16th-note slot. */
export const TICKS_PER_SLOT = 6;
/** Ticks per v2 4/4 bar (16 slots). */
const V2_BAR = 16;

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

const times = (x: unknown) => (typeof x === "number" ? x * TICKS_PER_SLOT : x);

/**
 * The meter a v2 riff needs so its length is whole bars. v2 riffs were only required to end on a beat, so a
 * riff of 12 slots (3 beats) can't be cut into 4/4 bars: it gets 3/4. 4/4 when it fits, then 3/4 and 2/4,
 * else one bar of its whole length in quarter notes (5/4, 7/4). undefined means the song's 4/4 is fine.
 */
export function meterForV2Length(slots: number): { beats: number; unit: 4 } | undefined {
  if (!Number.isInteger(slots) || slots <= 0 || slots % V2_BAR === 0 || slots % 4 !== 0) return undefined;
  const beats = slots / 4;
  for (const b of [3, 2]) if (beats % b === 0) return { beats: b, unit: 4 };
  return { beats: Math.min(64, beats), unit: 4 };
}

/** One v2 riff (16th-note slots) as v3 (ticks). Unknown fields are kept. */
export function riffV2toV3(riff: unknown): unknown {
  if (!isObj(riff)) return riff;
  const out: Record<string, unknown> = { ...riff, length: times(riff.length) };
  if (Array.isArray(riff.chords)) out.chords = riff.chords.map((c) => (isObj(c) ? { ...c, slot: times(c.slot) } : c));
  if (Array.isArray(riff.notes)) out.notes = riff.notes.map((n) => (isObj(n) ? { ...n, slot: times(n.slot) } : n));
  const meter = typeof riff.length === "number" && riff.timeSignature === undefined ? meterForV2Length(riff.length) : undefined;
  if (meter) out.timeSignature = meter;
  return out;
}

/** The format a song object is written in: 1 (tab rows), 2 (16th-note slots) or 3 (ticks). */
export function songVersion(raw: Record<string, unknown>): 1 | 2 | 3 {
  if (raw.formatVersion === 3) return 3;
  if (raw.formatVersion === 1) return 1;
  if (raw.formatVersion === 2) return 2;
  const meta = isObj(raw.meta) ? raw.meta : {};
  // no formatVersion: v3 when it says so through its tick grid, v1 when every riff is tab rows, else v2
  if (meta.ticksPerBeat === 24 || meta.timeSignature !== undefined) return 3;
  const riffs = Array.isArray(raw.riffs) ? raw.riffs : [];
  if (riffs.length && riffs.every(isRiffV1)) return 1;
  return 2;
}

/**
 * Converts a v1 or v2 song to v3 and sets formatVersion: 3. Safe to call on anything:
 * - v1 riffs (rows/chords{col}/slots) are parsed to v2 notes first, in any song.
 * - v2 slots, chord slots, lengths and line ranges are multiplied by 6, with meta.timeSignature 4/4 and
 *   meta.ticksPerBeat 24. A riff whose length isn't whole 4/4 bars gets its own meter (see meterForV2Length).
 * - A v3 song is returned as it is, except that a riff still sent as tab rows is converted (to ticks).
 * Non-objects come back unchanged.
 */
export function migrateSong<T = unknown>(raw: T): T {
  if (!isObj(raw)) return raw;
  const version = songVersion(raw);
  const riffs = Array.isArray(raw.riffs) ? raw.riffs : null;
  const hasRows = riffs?.some(isRiffV1) ?? false;
  if (version === 3 && !hasRows) return raw;
  const out: Record<string, unknown> = { ...raw, formatVersion: 3 };
  if (version === 3) {
    // a v3 song with a riff written as tab rows: only that riff needs converting
    out.riffs = riffs!.map((r) => (isRiffV1(r) ? riffV2toV3(migrateRiff(r)) : r));
    return out as T;
  }
  if (riffs) out.riffs = riffs.map((r) => riffV2toV3(isRiffV1(r) ? migrateRiff(r) : r));
  const meta = isObj(raw.meta) ? raw.meta : null;
  if (meta) out.meta = { ...meta, timeSignature: { beats: 4, unit: 4 }, ticksPerBeat: 24 };
  if (Array.isArray(raw.sections))
    out.sections = raw.sections.map((sec) =>
      isObj(sec) && Array.isArray(sec.lines)
        ? { ...sec, lines: sec.lines.map((l) => (isObj(l) ? { ...l, fromSlot: times(l.fromSlot), toSlot: times(l.toSlot) } : l)) }
        : sec,
    );
  return out as T;
}
