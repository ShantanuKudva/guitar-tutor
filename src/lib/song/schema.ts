import { z } from "zod";
import { migrateSong } from "./migrate";
import { FOUR_FOUR, TICKS_PER_QUARTER, barTicks, meterLabel, type TimeSignature as Meter } from "@/lib/music/meter";

/*
 * song.json schema. Everything that reads or writes songs goes through SongSchema, including the
 * import agent's save_song tool, so the cross-field messages below are written for Claude to act on.
 * Format version 3: riffs store notes as data ({ slot, string, fret }) where `slot` is a TICK, 24 to a
 * quarter note (16th = 6, 8th triplet = 8, 16th triplet = 4, 32nd = 3). The song has a time signature
 * (default 4/4) and a riff may override it; a riff is a whole number of its bars. v1 files (ASCII tab rows)
 * and v2 files (16th-note slots) are converted on parse by migrateSong(). Note strings and chord-shape frets
 * are HIGH e FIRST (string 0 = high e); `meta.tuning` is LOW to HIGH.
 */

export const DynamicSchema = z.enum(["pp", "p", "mp", "mf", "f", "ff"]);
export const CategorySchema = z.enum(["fingerpicking", "strumming", "arpeggios", "riffs", "percussive", "chord-melody"]);
export const InstrumentSchema = z.enum(["acoustic", "electric"]);

const NoteNameSchema = z
  .string()
  .regex(/^[A-G][#b♯♭]?$/, 'expected a note name like "E", "F#" or "B♭"');

export const TimeSignatureSchema = z.object({
  /** Beats per bar, e.g. 6 in 6/8. */
  beats: z.int().min(1).max(64),
  /** The note value of one beat: 4 = quarter, 8 = eighth. */
  unit: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(8), z.literal(16)], {
    error: "unit must be 1, 2, 4, 8 or 16 (the note value of one beat)",
  }),
});

export const MetaSchema = z.object({
  title: z.string().min(1),
  artist: z.string().min(1),
  instrument: InstrumentSchema,
  categories: z.array(CategorySchema).min(1, "pick at least one category"),
  difficulty: z.int().min(1).max(5),
  tuning: z.array(NoteNameSchema).length(6, "tuning needs 6 note names, low string to high"),
  capo: z.int().min(0).max(12),
  key: z.string().min(1),
  /** Quarter notes per minute, in every meter (a 6/8 song at dotted quarter = 60 has bpm 90). */
  bpm: z.int().min(30).max(240),
  /** The song's time signature. Riffs may override it. */
  timeSignature: TimeSignatureSchema.default({ beats: 4, unit: 4 }),
  /** Ticks per quarter note. Always 24 in format v3. */
  ticksPerBeat: z.literal(TICKS_PER_QUARTER, { error: "ticksPerBeat must be 24 (ticks per quarter note)" }).default(TICKS_PER_QUARTER),
  source: z.string(),
  importedAt: z.iso.datetime(),
  /** Names of meta fields that were guessed rather than read from the source, e.g. ["bpm"]. */
  estimated: z.array(z.string()).optional(),
});

export const ChordShapeSchema = z.object({
  /** 6 entries, high e first; null = muted string, 0 = open (relative to the capo). */
  frets: z.array(z.int().min(0).max(24).nullable()).length(6, "frets needs 6 entries, high e first"),
  fingers: z.array(z.int().min(0).max(4)).length(6, "fingers needs 6 entries, high e first"),
  barre: z.int().min(1).max(24).optional(),
});

export const RiffChordSchema = z.object({
  name: z.string().min(1),
  /** Tick inside the riff where this chord starts (24 per quarter note). The first chord starts at 0. */
  slot: z.int().min(0),
});

export const NoteSchema = z.object({
  /** Start time inside the riff in TICKS, 24 per quarter note (16th = 6). A bar of 4/4 is 96 ticks. */
  slot: z.int().min(0),
  /** 0 = high e … 5 = low E. */
  string: z.int().min(0).max(5),
  /** Tab fret, counted from the capo. 0 = open. */
  fret: z.int().min(0).max(24),
  /** Reached by sliding from fret `from` on the same string: not picked again. */
  slide: z.object({ from: z.int().min(0).max(24) }).optional(),
  /** Tied from the previous note on this string: keeps ringing, not picked again. */
  tie: z.boolean().optional(),
  /** Muted (x) note: a percussive, pitchless hit. */
  mute: z.boolean().optional(),
  /** Bent up by `amount` semitones after the pick; `release` lets it back down before the next note. */
  bend: z
    .object({
      amount: z.union([z.literal(0.5), z.literal(1), z.literal(1.5), z.literal(2)], {
        error: "bend amount must be 0.5, 1, 1.5 or 2 semitones",
      }),
      release: z.boolean().optional(),
    })
    .optional(),
  /** How long the note rings, in ticks. Optional: without it a note rings until the string plays again. */
  duration: z.int().min(1).optional(),
});

export const RiffSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  /** Length in ticks: a whole number of bars of the riff's time signature. */
  length: z.int().min(1),
  /** Overrides the song's time signature for this riff. */
  timeSignature: TimeSignatureSchema.optional(),
  chords: z.array(RiffChordSchema).min(1),
  /** Sorted by slot, then string. */
  notes: z.array(NoteSchema),
});

export const ArrangementEntrySchema = z.object({
  riffId: z.string().min(1),
  dynamic: DynamicSchema,
});

export const LineChordSchema = z.object({
  name: z.string().min(1),
  /** Character position in the lyric where the chord sits. */
  pos: z.int().min(0),
});

export const LineSchema = z.object({
  chords: z.array(LineChordSchema),
  lyric: z.string(),
  riffId: z.string().min(1),
  /** Index into `arrangement`. */
  pass: z.int().min(0),
  fromSlot: z.int().min(0),
  toSlot: z.int().min(1),
});

export const SectionSchema = z.object({
  name: z.string().min(1),
  lines: z.array(LineSchema),
});

const BaseSongSchema = z.object({
  /** 3 = notes on a 24-per-quarter tick grid with meters. v1 and v2 files are migrated on read by migrateSong(). */
  formatVersion: z.literal(3).default(3),
  meta: MetaSchema,
  chords: z.record(z.string().min(1), ChordShapeSchema),
  riffs: z.array(RiffSchema).min(1),
  arrangement: z.array(ArrangementEntrySchema).min(1),
  sections: z.array(SectionSchema),
});

type HasMeter = { meta: { timeSignature?: Meter } };

/** The meter a riff is played in: its own override, else the song's, else 4/4. */
export function riffMeter(song: HasMeter, riff: { timeSignature?: Meter }): Meter {
  return riff.timeSignature ?? song.meta.timeSignature ?? FOUR_FOUR;
}

/** Each chord's stretch of a riff, in ticks: [start, end). The last chord runs to the riff's length. */
export function chordSpans(riff: { length: number; chords: { name: string; slot: number }[] }): { name: string; start: number; end: number }[] {
  return riff.chords.map((c, k) => ({ name: c.name, start: c.slot, end: k + 1 < riff.chords.length ? riff.chords[k + 1].slot : riff.length }));
}

export const SongSchema = z.preprocess((raw) => migrateSong(raw), BaseSongSchema).superRefine((song, ctx) => {
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  const chordExists = (name: string) => Object.prototype.hasOwnProperty.call(song.chords, name);
  const riffTotals = new Map<string, number>();

  song.riffs.forEach((riff, i) => {
    if (riffTotals.has(riff.id)) issue(["riffs", i, "id"], `duplicate riff id "${riff.id}"`);
    const total = riff.length;
    riffTotals.set(riff.id, total);

    const meter = riffMeter(song, riff);
    const bar = barTicks(meter);
    if (total % bar !== 0)
      issue(
        ["riffs", i, "length"],
        `length ${total} is not a whole number of ${meterLabel(meter)} bars (${bar} ticks each at 24 ticks per quarter note); use ${Math.max(1, Math.round(total / bar)) * bar}, or give the riff its own timeSignature`,
      );

    riff.chords.forEach((c, k) => {
      if (!chordExists(c.name)) issue(["riffs", i, "chords", k, "name"], `chord "${c.name}" is not defined in chords`);
      if (k === 0 && c.slot !== 0) issue(["riffs", i, "chords", k, "slot"], `the first chord must start at slot 0, not ${c.slot}`);
      if (k > 0 && c.slot <= riff.chords[k - 1].slot)
        issue(
          ["riffs", i, "chords", k, "slot"],
          `slot ${c.slot} must be greater than the previous chord's slot ${riff.chords[k - 1].slot}`,
        );
      if (c.slot >= total) issue(["riffs", i, "chords", k, "slot"], `slot ${c.slot} is past the end of the riff (length ${total})`);
    });

    const seen = new Set<string>();
    riff.notes.forEach((n, k) => {
      const at = ["riffs", i, "notes", k];
      if (n.slot >= total) issue([...at, "slot"], `note at slot ${n.slot} is past the end of the riff (length ${total}); expected 0 ≤ slot < ${total}`);
      const prev = riff.notes[k - 1];
      if (prev && (n.slot < prev.slot || (n.slot === prev.slot && n.string < prev.string)))
        issue(at, `notes must be sorted by slot, then string: {slot ${n.slot}, string ${n.string}} comes after {slot ${prev.slot}, string ${prev.string}}`);
      const key = `${n.slot}:${n.string}`;
      if (seen.has(key)) issue(at, `two notes on string ${n.string} at slot ${n.slot}; a string plays one note at a time`);
      seen.add(key);
      if (n.bend && n.mute) issue([...at, "bend"], "a muted (x) note has no pitch to bend; drop bend or mute");
    });
  });

  song.arrangement.forEach((a, i) => {
    if (!riffTotals.has(a.riffId)) issue(["arrangement", i, "riffId"], `no riff with id "${a.riffId}"`);
  });

  song.sections.forEach((sec, si) => {
    sec.lines.forEach((line, li) => {
      const at = (...rest: (string | number)[]) => ["sections", si, "lines", li, ...rest];
      line.chords.forEach((c, k) => {
        if (!chordExists(c.name)) issue(at("chords", k, "name"), `chord "${c.name}" is not defined in chords`);
      });

      const total = riffTotals.get(line.riffId);
      if (total === undefined) {
        issue(at("riffId"), `no riff with id "${line.riffId}"`);
        return;
      }
      const entry = song.arrangement[line.pass];
      if (!entry)
        issue(at("pass"), `pass ${line.pass} is out of range; arrangement has ${song.arrangement.length} entries (0–${song.arrangement.length - 1})`);
      else if (entry.riffId !== line.riffId)
        issue(at("pass"), `arrangement[${line.pass}] plays riff "${entry.riffId}", but this line says "${line.riffId}"`);

      if (line.fromSlot >= line.toSlot)
        issue(at("fromSlot"), `fromSlot ${line.fromSlot} must be less than toSlot ${line.toSlot}`);
      if (line.toSlot > total)
        issue(
          at("toSlot"),
          `toSlot ${line.toSlot} is past the end of riff "${line.riffId}" (${total} ticks); expected 0 ≤ fromSlot < toSlot ≤ ${total}`,
        );

    });
  });
});


/**
 * Import-quality rules, checked only when Claude saves a song (save_song) and when a reviewed import is
 * saved. Songs already in the library are loaded with the plain SongSchema, so tightening these rules
 * never stops a saved song from opening.
 */
export const ImportSongSchema = SongSchema.superRefine((song, ctx) => {
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  const total = (riffId: string) => song.riffs.find((x) => x.id === riffId)?.length ?? 0;
  song.sections.forEach((sec, si) => {
    sec.lines.forEach((line, li) => {
      const at = (...rest: (string | number)[]) => ["sections", si, "lines", li, ...rest];
      const riffTotal = total(line.riffId);
      // The lyric line must sit on the music it is sung over: its chords have to be the riff's chords in
      // [fromSlot, toSlot), in order. Otherwise the highlight and the words drift apart during playback.
      const riff = song.riffs.find((r) => r.id === line.riffId);
      if (riff && line.fromSlot < line.toSlot && line.toSlot <= riffTotal) {
        const overlapping: { name: string; start: number }[] = [];
        for (const span of chordSpans(riff))
          if (span.start < line.toSlot && span.end > line.fromSlot) overlapping.push({ name: span.name, start: span.start });
        const expected = overlapping.map((c) => c.name);
        // a line may start part-way through a chord; then listing that carried-over chord is optional
        const carried = overlapping.length > 0 && overlapping[0].start < line.fromSlot ? expected.slice(1) : null;
        const got = line.chords.map((c) => c.name);
        const same = (a: string[]) => a.length === got.length && a.every((n, k) => n === got[k]);
        if (got.length > 0 && !same(expected) && !(carried && same(carried)))
          issue(
            at("chords"),
            `line chords [${got.join(" ")}] don't match riff "${line.riffId}" ticks ${line.fromSlot}–${line.toSlot}, which play [${expected.join(" ")}]. Change the slot range, or add a riff variant whose chords match this line`,
          );

        const words = line.lyric.trim() ? line.lyric.trim().split(/\s+/).length : 0;
        // roughly one bar (of the riff's meter) per 8 sung words, so a long line isn't squeezed into a single bar
        const meter = riffMeter(song, riff);
        const bar = barTicks(meter);
        const bars = words > 3 ? Math.ceil(words / 8) : 0;
        if (line.toSlot - line.fromSlot < bars * bar)
          issue(
            at("toSlot"),
            `a lyric line of ${words} words gets only ${line.toSlot - line.fromSlot} ticks; give it at least ${bars * bar} ticks (${bars} bar${bars > 1 ? "s" : ""} of ${meterLabel(meter)}, ${bar} ticks each) of its riff`,
          );
      }
    });
  });
});

export type Dynamic = z.infer<typeof DynamicSchema>;
export type Category = z.infer<typeof CategorySchema>;
export type Instrument = z.infer<typeof InstrumentSchema>;
export type Meta = z.infer<typeof MetaSchema>;
export type TimeSignature = z.infer<typeof TimeSignatureSchema>;
export type ChordShape = z.infer<typeof ChordShapeSchema>;
export type RiffChord = z.infer<typeof RiffChordSchema>;
export type Note = z.infer<typeof NoteSchema>;
export type Riff = z.infer<typeof RiffSchema>;
export type ArrangementEntry = z.infer<typeof ArrangementEntrySchema>;
export type LineChord = z.infer<typeof LineChordSchema>;
export type Line = z.infer<typeof LineSchema>;
export type Section = z.infer<typeof SectionSchema>;
export type Song = z.infer<typeof SongSchema>;

const IDENT = /^[A-Za-z_$][\w$]*$/;

/** `["riffs", 2, "length"]` → `riffs[2].length`; odd record keys are quoted: `chords["A/E"]`. */
export function formatPath(path: readonly PropertyKey[]): string {
  let out = "";
  for (const seg of path) {
    if (typeof seg === "number") out += `[${seg}]`;
    else if (typeof seg === "string" && IDENT.test(seg)) out += out ? `.${seg}` : seg;
    else out += `[${JSON.stringify(String(seg))}]`;
  }
  return out || "(root)";
}

/** One line per issue, e.g. `riffs[2].length: length 18 is not a multiple of 4; ...`. */
export function formatSongErrors(error: z.ZodError): string[] {
  return error.issues.map((i) => `${formatPath(i.path)}: ${i.message}`);
}

export type SongValidation = { ok: true; song: Song } | { ok: false; errors: string[] };

/** Parse unknown data as a song, returning formatted errors instead of throwing. */
export function validateSong(data: unknown, opts: { strict?: boolean } = {}): SongValidation {
  const r = (opts.strict ? ImportSongSchema : SongSchema).safeParse(data);
  return r.success ? { ok: true, song: r.data } : { ok: false, errors: formatSongErrors(r.error) };
}
