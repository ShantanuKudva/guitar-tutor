import { describe, expect, it } from "vitest";
import { SongSchema, formatSongErrors, validateSong, type Song } from "./schema";
import seed from "../../../seed/songs/capo-study-no-1/song.json";

const clone = (): Song => structuredClone(seed) as unknown as Song;
const errorsFor = (data: unknown) => {
  const r = SongSchema.safeParse(data);
  expect(r.success).toBe(false);
  return r.success ? [] : formatSongErrors(r.error);
};

describe("SongSchema", () => {
  it("accepts the seed song", () => {
    const r = SongSchema.safeParse(seed);
    if (!r.success) throw new Error(formatSongErrors(r.error).join("\n"));
    expect(r.data.meta.title).toBe("Capo Study No. 1");
    expect(r.data.formatVersion).toBe(2);
    expect(r.data.sections.flatMap((s) => s.lines).every((l) => l.lyric === "")).toBe(true);
  });

  it("rejects a length that isn't a multiple of 4", () => {
    const s = clone();
    s.riffs[2].length = 18;
    expect(errorsFor(s)).toContain("riffs[2].length: length 18 is not a multiple of 4; a riff ends on a beat (a 4/4 bar is 16 slots)");
  });

  it("rejects chord slots that don't start at 0, don't increase, or fall past the end", () => {
    const s = clone();
    s.riffs[1].chords[0].slot = 2;
    s.riffs[0].chords[2].slot = 16; // same as the chord before
    s.riffs[2].chords[1].slot = 16; // riff "turn" is 16 long
    const errs = errorsFor(s);
    expect(errs).toContain("riffs[1].chords[0].slot: the first chord must start at slot 0, not 2");
    expect(errs).toContain("riffs[0].chords[2].slot: slot 16 must be greater than the previous chord's slot 16");
    expect(errs).toContain("riffs[2].chords[1].slot: slot 16 is past the end of the riff (length 16)");
  });

  it("rejects notes past the end, out of order, or doubled on one string", () => {
    const s = clone();
    const turn = s.riffs[2];
    turn.notes.push({ slot: 16, string: 0, fret: 3 });
    const errs = errorsFor(s);
    expect(errs).toContain(`riffs[2].notes[${turn.notes.length - 1}].slot: note at slot 16 is past the end of the riff (length 16); expected 0 ≤ slot < 16`);

    const t = clone();
    t.riffs[2].notes.reverse();
    expect(errorsFor(t).some((e) => e.startsWith("riffs[2].notes[1]: notes must be sorted by slot, then string"))).toBe(true);

    const u = clone();
    u.riffs[2].notes.splice(1, 0, { ...u.riffs[2].notes[0], fret: 5 });
    expect(errorsFor(u)).toContain("riffs[2].notes[1]: two notes on string 5 at slot 0; a string plays one note at a time");
  });

  it("accepts neighbouring 16ths and two-digit frets on one string, slides, ties and mutes", () => {
    const s = clone();
    s.riffs[2].notes = [
      { slot: 0, string: 0, fret: 1 },
      { slot: 1, string: 0, fret: 3 },
      { slot: 2, string: 0, fret: 12, slide: { from: 3 } },
      { slot: 3, string: 0, fret: 12, tie: true },
      { slot: 4, string: 5, fret: 0, mute: true },
    ];
    expect(validateSong(s, { strict: true })).toMatchObject({ ok: true });
  });

  it("rejects a fret over 24 and a string over 5", () => {
    const s = clone();
    s.riffs[2].notes[0] = { slot: 0, string: 6, fret: 25 };
    const errs = errorsFor(s);
    expect(errs.some((e) => e.startsWith("riffs[2].notes[0].string: "))).toBe(true);
    expect(errs.some((e) => e.startsWith("riffs[2].notes[0].fret: "))).toBe(true);
  });

  it("rejects a toSlot past the end of the riff", () => {
    const s = clone();
    s.sections[2].lines[1].toSlot = 20;
    expect(errorsFor(s)).toContain(
      'sections[2].lines[1].toSlot: toSlot 20 is past the end of riff "turn" (16 slots); expected 0 ≤ fromSlot < toSlot ≤ 16',
    );
  });

  it("rejects fromSlot ≥ toSlot", () => {
    const s = clone();
    s.sections[1].lines[0].fromSlot = 32;
    expect(errorsFor(s)).toContain("sections[1].lines[0].fromSlot: fromSlot 32 must be less than toSlot 32");
  });

  it("rejects unknown riffs, mismatched passes and unknown chords", () => {
    const s = clone();
    s.arrangement[0].riffId = "nope";
    s.sections[2].lines[0].pass = 4;
    s.sections[0].lines[0].chords[0].name = "Dm";
    s.riffs[0].chords[1].name = "E7";
    const errs = errorsFor(s);
    expect(errs).toContain('arrangement[0].riffId: no riff with id "nope"');
    expect(errs).toContain('sections[2].lines[0].pass: arrangement[4] plays riff "turn", but this line says "lift"');
    expect(errs).toContain('sections[0].lines[0].chords[0].name: chord "Dm" is not defined in chords');
    expect(errs).toContain('riffs[0].chords[1].name: chord "E7" is not defined in chords');
  });

  it("formats base-schema errors with paths", () => {
    const s = clone() as unknown as { meta: Record<string, unknown> };
    s.meta.difficulty = 9;
    s.meta.categories = [];
    const errs = errorsFor(s);
    expect(errs.some((e) => e.startsWith("meta.difficulty: "))).toBe(true);
    expect(errs.some((e) => e.startsWith("meta.categories: "))).toBe(true);
  });

  it("validateSong returns errors as strings", () => {
    expect(validateSong(seed).ok).toBe(true);
    const bad = validateSong({ meta: {} });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors.length).toBeGreaterThan(0);
  });
});
