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
    expect(r.data.sections.flatMap((s) => s.lines).every((l) => l.lyric === "")).toBe(true);
  });

  it("rejects slots that don't add up to a multiple of 4", () => {
    const s = clone();
    s.riffs[2].slots = [8, 10];
    expect(errorsFor(s)).toContain("riffs[2].slots: chord slots add up to 18, expected a multiple of 4");
  });

  it("rejects a chord/slot count mismatch", () => {
    const s = clone();
    s.riffs[1].slots = [16, 16, 8, 8];
    expect(errorsFor(s)).toContain("riffs[1].slots: 4 slot counts for 3 chords, expected one per chord");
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

  it("rejects ragged rows", () => {
    const s = clone();
    s.riffs[3].rows[2] = s.riffs[3].rows[2] + "--";
    expect(errorsFor(s)).toContain("riffs[3].rows[2]: row is 70 characters, expected 68 like rows[0]");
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
