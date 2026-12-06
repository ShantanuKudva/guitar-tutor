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
    expect(r.data.formatVersion).toBe(3);
    expect(r.data.meta.timeSignature).toEqual({ beats: 4, unit: 4 });
    expect(r.data.meta.ticksPerBeat).toBe(24);
    expect(r.data.sections.flatMap((s) => s.lines).every((l) => l.lyric === "")).toBe(true);
  });

  it("rejects a length that isn't a whole number of bars", () => {
    const s = clone();
    s.riffs[2].length = 120;
    expect(errorsFor(s)).toContain(
      "riffs[2].length: length 120 is not a whole number of 4/4 bars (96 ticks each at 24 ticks per quarter note); use 96, or give the riff its own timeSignature",
    );
  });

  it("rejects chord slots that don't start at 0, don't increase, or fall past the end", () => {
    const s = clone();
    s.riffs[1].chords[0].slot = 12;
    s.riffs[0].chords[2].slot = 96; // same as the chord before
    s.riffs[2].chords[1].slot = 96; // riff "turn" is 96 ticks long
    const errs = errorsFor(s);
    expect(errs).toContain("riffs[1].chords[0].slot: the first chord must start at slot 0, not 12");
    expect(errs).toContain("riffs[0].chords[2].slot: slot 96 must be greater than the previous chord's slot 96");
    expect(errs).toContain("riffs[2].chords[1].slot: slot 96 is past the end of the riff (length 96)");
  });

  it("rejects notes past the end, out of order, or doubled on one string", () => {
    const s = clone();
    const turn = s.riffs[2];
    turn.notes.push({ slot: 96, string: 0, fret: 3 });
    const errs = errorsFor(s);
    expect(errs).toContain(`riffs[2].notes[${turn.notes.length - 1}].slot: note at slot 96 is past the end of the riff (length 96); expected 0 ≤ slot < 96`);

    const t = clone();
    t.riffs[2].notes.reverse();
    expect(errorsFor(t).some((e) => e.startsWith("riffs[2].notes[1]: notes must be sorted by slot, then string"))).toBe(true);

    const u = clone();
    u.riffs[2].notes.splice(1, 0, { ...u.riffs[2].notes[0], fret: 5 });
    expect(errorsFor(u)).toContain("riffs[2].notes[1]: two notes on string 5 at slot 0; a string plays one note at a time");
  });

  it("accepts neighbouring 16ths, triplets, 32nds, two-digit frets, slides, ties, mutes, bends and durations", () => {
    const s = clone();
    s.riffs[2].notes = [
      { slot: 0, string: 0, fret: 1 },
      { slot: 6, string: 0, fret: 3 },
      { slot: 12, string: 0, fret: 12, slide: { from: 3 } },
      { slot: 18, string: 0, fret: 12, tie: true },
      { slot: 24, string: 5, fret: 0, mute: true },
      { slot: 32, string: 1, fret: 5, duration: 8 }, // 8th triplet
      { slot: 40, string: 1, fret: 7, bend: { amount: 1 } },
      { slot: 48, string: 2, fret: 7, bend: { amount: 2, release: true } },
      { slot: 51, string: 2, fret: 5 }, // a 32nd
    ];
    expect(validateSong(s, { strict: true })).toMatchObject({ ok: true });
  });

  it("rejects odd bend amounts and bends on muted notes", () => {
    const s = clone() as unknown as { riffs: { notes: Record<string, unknown>[] }[] };
    s.riffs[2].notes[0] = { slot: 0, string: 5, fret: 1, bend: { amount: 3 } };
    expect(errorsFor(s)).toContain("riffs[2].notes[0].bend.amount: bend amount must be 0.5, 1, 1.5 or 2 semitones");
    const t = clone() as unknown as { riffs: { notes: Record<string, unknown>[] }[] };
    t.riffs[2].notes[1] = { slot: 12, string: 2, fret: 2, mute: true, bend: { amount: 1 } };
    expect(errorsFor(t)).toContain("riffs[2].notes[1].bend: a muted (x) note has no pitch to bend; drop bend or mute");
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
    s.sections[2].lines[1].toSlot = 120;
    expect(errorsFor(s)).toContain(
      'sections[2].lines[1].toSlot: toSlot 120 is past the end of riff "turn" (96 ticks); expected 0 ≤ fromSlot < toSlot ≤ 96',
    );
  });

  it("rejects fromSlot ≥ toSlot", () => {
    const s = clone();
    s.sections[1].lines[0].fromSlot = 192;
    expect(errorsFor(s)).toContain("sections[1].lines[0].fromSlot: fromSlot 192 must be less than toSlot 192");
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

  it("rejects a time signature unit the format doesn't have, and a ticksPerBeat other than 24", () => {
    const s = clone() as unknown as { meta: Record<string, unknown> };
    s.meta.timeSignature = { beats: 4, unit: 3 };
    s.meta.ticksPerBeat = 4;
    const errs = errorsFor(s);
    expect(errs).toContain("meta.timeSignature.unit: unit must be 1, 2, 4, 8 or 16 (the note value of one beat)");
    expect(errs).toContain("meta.ticksPerBeat: ticksPerBeat must be 24 (ticks per quarter note)");
  });

  it("validateSong returns errors as strings", () => {
    expect(validateSong(seed).ok).toBe(true);
    const bad = validateSong({ meta: {} });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors.length).toBeGreaterThan(0);
  });
});

/** A one-riff song in any meter: `bars` bars, a note on every eighth, one lyric line over the whole riff. */
function meterSong(beats: number, unit: number, bars: number, opts: { lyric?: string; riffMeter?: [number, number] } = {}) {
  const meter = opts.riffMeter ?? [beats, unit];
  const bar = (meter[0] * 96) / meter[1];
  const length = bar * bars;
  return {
    formatVersion: 3,
    meta: {
      title: "Meter",
      artist: "Test",
      instrument: "acoustic",
      categories: ["strumming"],
      difficulty: 1,
      tuning: ["E", "A", "D", "G", "B", "E"],
      capo: 0,
      key: "Em",
      bpm: 90,
      timeSignature: { beats, unit },
      ticksPerBeat: 24,
      source: "test",
      importedAt: "2026-12-05T00:00:00.000Z",
    },
    chords: { Em: { frets: [0, 0, 0, 2, 2, 0], fingers: [0, 0, 0, 2, 3, 0] } } as Record<string, { frets: (number | null)[]; fingers: number[] }>,
    riffs: [
      {
        id: "r",
        name: "R",
        length,
        ...(opts.riffMeter ? { timeSignature: { beats: opts.riffMeter[0], unit: opts.riffMeter[1] } } : {}),
        chords: [{ name: "Em", slot: 0 }],
        notes: Array.from({ length: length / 12 }, (_, k) => ({ slot: k * 12, string: k % 6, fret: 0 })),
      },
    ],
    arrangement: [{ riffId: "r", dynamic: "mf" }],
    sections: [
      { name: "A", lines: [{ chords: [{ name: "Em", pos: 0 }], lyric: opts.lyric ?? "", riffId: "r", pass: 0, fromSlot: 0, toSlot: length }] },
    ],
  };
}

describe("SongSchema in other meters", () => {
  it.each([
    [3, 4, 72],
    [6, 8, 72],
    [12, 8, 144],
    [7, 8, 84],
  ])("accepts whole bars of %i/%i (%i ticks a bar) and rejects a riff that stops mid-bar", (beats, unit, bar) => {
    expect(validateSong(meterSong(beats, unit, 2), { strict: true })).toMatchObject({ ok: true });
    const s = meterSong(beats, unit, 2);
    s.riffs[0].length = bar * 2 - 12; // an eighth short
    s.riffs[0].notes = s.riffs[0].notes.filter((n) => n.slot < s.riffs[0].length);
    s.sections[0].lines[0].toSlot = s.riffs[0].length;
    expect(errorsFor(s)).toContain(
      `riffs[0].length: length ${bar * 2 - 12} is not a whole number of ${beats}/${unit} bars (${bar} ticks each at 24 ticks per quarter note); use ${bar * 2}, or give the riff its own timeSignature`,
    );
  });

  it("lets one riff override the song's meter: a 7/8 riff in a 4/4 song is whole 7/8 bars", () => {
    expect(validateSong(meterSong(4, 4, 2, { riffMeter: [7, 8] }), { strict: true })).toMatchObject({ ok: true });
    const s = meterSong(4, 4, 2, { riffMeter: [7, 8] });
    s.riffs[0].length = 96; // a 4/4 bar is not a whole number of 7/8 bars
    s.riffs[0].notes = s.riffs[0].notes.filter((n) => n.slot < 96);
    s.sections[0].lines[0].toSlot = 96;
    expect(errorsFor(s).some((e) => e.startsWith("riffs[0].length: length 96 is not a whole number of 7/8 bars (84 ticks each"))).toBe(true);
  });

  it("counts words per bar of the riff's meter for the import rule", () => {
    const words = "one two three four five six seven eight nine";
    // 9 words need 2 bars: two 12/8 bars pass, one does not
    expect(validateSong(meterSong(12, 8, 2, { lyric: words }), { strict: true })).toMatchObject({ ok: true });
    const one = validateSong(meterSong(12, 8, 1, { lyric: words }), { strict: true });
    expect(one.ok ? [] : one.errors).toContain(
      "sections[0].lines[0].toSlot: a lyric line of 9 words gets only 144 ticks; give it at least 288 ticks (2 bars of 12/8, 144 ticks each) of its riff",
    );
    // the base schema doesn't apply import rules
    expect(validateSong(meterSong(12, 8, 1, { lyric: words })).ok).toBe(true);
    // in 3/4 two bars are 144 ticks
    const waltz = validateSong(meterSong(3, 4, 1, { lyric: words }), { strict: true });
    expect(waltz.ok ? [] : waltz.errors).toContain(
      "sections[0].lines[0].toSlot: a lyric line of 9 words gets only 72 ticks; give it at least 144 ticks (2 bars of 3/4, 72 ticks each) of its riff",
    );
  });

  it("checks line chords against the riff's chords by tick in 6/8", () => {
    const s = meterSong(6, 8, 2);
    s.chords.C = { frets: [0, 1, 0, 2, 3, null], fingers: [0, 1, 0, 2, 3, 0] };
    s.riffs[0].chords.push({ name: "C", slot: 72 });
    const r = validateSong(s, { strict: true });
    expect(r.ok ? [] : r.errors).toContain(
      'sections[0].lines[0].chords: line chords [Em] don\'t match riff "r" ticks 0–144, which play [Em C]. Change the slot range, or add a riff variant whose chords match this line',
    );
  });
});
