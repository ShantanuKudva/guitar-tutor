import { z } from "zod";

/*
 * song.json schema. Everything that reads or writes songs goes through SongSchema, including the
 * import agent's save_song tool, so the cross-field messages below are written for Claude to act on.
 * Strings in a riff's `rows` and frets in a chord shape are HIGH e FIRST; `meta.tuning` is LOW to HIGH.
 */

export const DynamicSchema = z.enum(["pp", "p", "mp", "mf", "f", "ff"]);
export const CategorySchema = z.enum(["fingerpicking", "strumming", "arpeggios", "riffs", "percussive", "chord-melody"]);
export const InstrumentSchema = z.enum(["acoustic", "electric"]);

const NoteNameSchema = z
  .string()
  .regex(/^[A-G][#b♯♭]?$/, 'expected a note name like "E", "F#" or "B♭"');

export const MetaSchema = z.object({
  title: z.string().min(1),
  artist: z.string().min(1),
  instrument: InstrumentSchema,
  categories: z.array(CategorySchema).min(1, "pick at least one category"),
  difficulty: z.int().min(1).max(5),
  tuning: z.array(NoteNameSchema).length(6, "tuning needs 6 note names, low string to high"),
  capo: z.int().min(0).max(12),
  key: z.string().min(1),
  bpm: z.int().min(30).max(240),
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
  /** Character column in the tab rows where this chord starts. */
  col: z.int().min(0),
});

export const RiffSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  /** 6 tab strings, high e first, all the same length. */
  rows: z.array(z.string().min(1)).length(6, "rows needs 6 tab strings, high e first"),
  chords: z.array(RiffChordSchema).min(1),
  /** 16th-note slots per chord, one per entry in `chords`. */
  slots: z.array(z.int().min(1)),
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
  meta: MetaSchema,
  chords: z.record(z.string().min(1), ChordShapeSchema),
  riffs: z.array(RiffSchema).min(1),
  arrangement: z.array(ArrangementEntrySchema).min(1),
  sections: z.array(SectionSchema),
});

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export const SongSchema = BaseSongSchema.superRefine((song, ctx) => {
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  const chordExists = (name: string) => Object.prototype.hasOwnProperty.call(song.chords, name);
  const riffTotals = new Map<string, number>();

  song.riffs.forEach((riff, i) => {
    if (riffTotals.has(riff.id)) issue(["riffs", i, "id"], `duplicate riff id "${riff.id}"`);
    const total = sum(riff.slots);
    riffTotals.set(riff.id, total);

    if (total % 4 !== 0) issue(["riffs", i, "slots"], `chord slots add up to ${total}, expected a multiple of 4`);
    if (riff.slots.length !== riff.chords.length)
      issue(
        ["riffs", i, "slots"],
        `${riff.slots.length} slot counts for ${riff.chords.length} chords, expected one per chord`,
      );

    const width = riff.rows[0]?.length ?? 0;
    riff.rows.forEach((row, r) => {
      if (r > 0 && row.length !== width)
        issue(["riffs", i, "rows", r], `row is ${row.length} characters, expected ${width} like rows[0]`);
    });

    riff.chords.forEach((c, k) => {
      if (!chordExists(c.name)) issue(["riffs", i, "chords", k, "name"], `chord "${c.name}" is not defined in chords`);
      if (k > 0 && c.col <= riff.chords[k - 1].col)
        issue(
          ["riffs", i, "chords", k, "col"],
          `col ${c.col} must be greater than the previous chord's col ${riff.chords[k - 1].col}`,
        );
      if (c.col >= width) issue(["riffs", i, "chords", k, "col"], `col ${c.col} is past the end of the rows (${width} characters)`);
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
          `toSlot ${line.toSlot} is past the end of riff "${line.riffId}" (${total} slots); expected 0 ≤ fromSlot < toSlot ≤ ${total}`,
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
  const total = (riffId: string) => {
    const r = song.riffs.find((x) => x.id === riffId);
    return r ? sum(r.slots) : 0;
  };
  // Strict rhythm grid: one tab character = one 16th note. Each chord's column span must equal its slots,
  // so notes land exactly on the beat instead of being squeezed or stretched from loose tab spacing.
  song.riffs.forEach((riff, i) => {
    const width = (riff.rows[0] ?? "").replace(/\|\s*$/, "").length;
    riff.chords.forEach((c, k) => {
      const end = k < riff.chords.length - 1 ? riff.chords[k + 1].col : width;
      const span = end - c.col;
      const want = riff.slots[k] ?? 0;
      const last = k === riff.chords.length - 1;
      if (last ? span < want || span > want + 2 : span !== want)
        issue(
          ["riffs", i, "chords", k, "col"],
          `riff "${riff.id}" chord ${k + 1} (${c.name}) spans ${span} tab characters but has ${want} slots. Write rows on a strict grid, one character per 16th note: this chord must cover exactly ${want} characters (next chord at col ${c.col + want}${k === riff.chords.length - 1 ? ", then the closing |" : ""})`,
        );
    });
  });

  song.sections.forEach((sec, si) => {
    sec.lines.forEach((line, li) => {
      const at = (...rest: (string | number)[]) => ["sections", si, "lines", li, ...rest];
      const riffTotal = total(line.riffId);
      // The lyric line must sit on the music it is sung over: its chords have to be the riff's chords in
      // [fromSlot, toSlot), in order. Otherwise the highlight and the words drift apart during playback.
      const riff = song.riffs.find((r) => r.id === line.riffId);
      if (riff && line.fromSlot < line.toSlot && line.toSlot <= riffTotal) {
        let start = 0;
        const overlapping: { name: string; start: number }[] = [];
        riff.chords.forEach((c, k) => {
          const end = start + (riff.slots[k] ?? 0);
          if (start < line.toSlot && end > line.fromSlot) overlapping.push({ name: c.name, start });
          start = end;
        });
        const expected = overlapping.map((c) => c.name);
        // a line may start part-way through a chord; then listing that carried-over chord is optional
        const carried = overlapping.length > 0 && overlapping[0].start < line.fromSlot ? expected.slice(1) : null;
        const got = line.chords.map((c) => c.name);
        const same = (a: string[]) => a.length === got.length && a.every((n, k) => n === got[k]);
        if (got.length > 0 && !same(expected) && !(carried && same(carried)))
          issue(
            at("chords"),
            `line chords [${got.join(" ")}] don't match riff "${line.riffId}" slots ${line.fromSlot}–${line.toSlot}, which play [${expected.join(" ")}]. Change the slot range, or add a riff variant whose chords match this line`,
          );

        const words = line.lyric.trim() ? line.lyric.trim().split(/\s+/).length : 0;
        // roughly one bar per 8 sung words, so a long line isn't squeezed into a single bar
        const minSlots = words > 3 ? 16 * Math.ceil(words / 8) : 0;
        if (line.toSlot - line.fromSlot < minSlots)
          issue(
            at("toSlot"),
            `a lyric line of ${words} words gets only ${line.toSlot - line.fromSlot} slots; give it at least ${minSlots} slots (${minSlots / 16} bar${minSlots > 16 ? "s" : ""}) of its riff`,
          );
      }
    });
  });
});

export type Dynamic = z.infer<typeof DynamicSchema>;
export type Category = z.infer<typeof CategorySchema>;
export type Instrument = z.infer<typeof InstrumentSchema>;
export type Meta = z.infer<typeof MetaSchema>;
export type ChordShape = z.infer<typeof ChordShapeSchema>;
export type RiffChord = z.infer<typeof RiffChordSchema>;
export type Riff = z.infer<typeof RiffSchema>;
export type ArrangementEntry = z.infer<typeof ArrangementEntrySchema>;
export type LineChord = z.infer<typeof LineChordSchema>;
export type Line = z.infer<typeof LineSchema>;
export type Section = z.infer<typeof SectionSchema>;
export type Song = z.infer<typeof SongSchema>;

const IDENT = /^[A-Za-z_$][\w$]*$/;

/** `["riffs", 2, "slots"]` → `riffs[2].slots`; odd record keys are quoted: `chords["A/E"]`. */
export function formatPath(path: readonly PropertyKey[]): string {
  let out = "";
  for (const seg of path) {
    if (typeof seg === "number") out += `[${seg}]`;
    else if (typeof seg === "string" && IDENT.test(seg)) out += out ? `.${seg}` : seg;
    else out += `[${JSON.stringify(String(seg))}]`;
  }
  return out || "(root)";
}

/** One line per issue, e.g. `riffs[2].slots: chord slots add up to 18, expected a multiple of 4`. */
export function formatSongErrors(error: z.ZodError): string[] {
  return error.issues.map((i) => `${formatPath(i.path)}: ${i.message}`);
}

export type SongValidation = { ok: true; song: Song } | { ok: false; errors: string[] };

/** Parse unknown data as a song, returning formatted errors instead of throwing. */
export function validateSong(data: unknown, opts: { strict?: boolean } = {}): SongValidation {
  const r = (opts.strict ? ImportSongSchema : SongSchema).safeParse(data);
  return r.success ? { ok: true, song: r.data } : { ok: false, errors: formatSongErrors(r.error) };
}
