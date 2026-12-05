import { describe, expect, it } from "vitest";
import { parseRiff } from "@/lib/music/tab";
import { validateSong, type Riff } from "@/lib/song/schema";
import { gridNotes, makeOnsets, makeSong, makeSync, type GridNote } from "./__fixtures__/song";
import { fitRhythm, recordClock } from "./fit";
import { placeNotes, rewriteSong, summaryText } from "./rewrite";

const TAB: [number[], number[]] = [
  [1, 4, 8, 12],
  [1, 4, 7, 9, 12],
];
const REAL = [0, 4, 8, 12, 16, 20, 24, 26, 28];

const frets = (r: Riff) => parseRiff(r).events.map((e) => e.notes.map((n) => `${n.s}:${n.f}:${n.slide}`).join(","));

const riff = (notes: GridNote[], length = 32): Riff => ({
  id: "t",
  name: "T",
  length,
  chords: [
    { name: "A", slot: 0 },
    { name: "B", slot: 16 },
  ],
  notes: gridNotes(notes),
});

describe("rewriteSong", () => {
  const song = makeSong(TAB);
  const fit = fitRhythm(song, recordClock(song, makeSync())!, makeOnsets(REAL));
  const { song: out, report } = rewriteSong(song, fit);

  it("keeps the song strictly valid, with the same chords, length and frets", () => {
    expect(validateSong(song, { strict: true }).ok).toBe(true);
    expect(validateSong(out, { strict: true })).toMatchObject({ ok: true });
    const [a, b] = [song.riffs[0], out.riffs[0]];
    expect(b.chords).toEqual(a.chords);
    expect(b.length).toBe(a.length);
    expect(frets(b)).toEqual(frets(a));
    expect(parseRiff(b).events.map((e) => e.slot)).toEqual(REAL);
    expect(out.sections).toEqual(song.sections);
    expect(out.arrangement).toEqual(song.arrangement);
  });

  it("reports each bar before and after", () => {
    expect(report.riffs).toHaveLength(1);
    expect(report.riffs[0].bars.map((b) => [b.chord, b.before, b.after, b.changed])).toEqual([
      ["A", [1, 4, 8, 12], [0, 4, 8, 12], true],
      ["B", [1, 4, 7, 9, 12], [0, 4, 8, 10, 12], true],
    ]);
    expect(report.summary).toMatchObject({ bars: 2, changed: 2, flagged: 0, riffsChanged: 1 });
    expect(report.summary.text).toBe("Moved notes in 2 of 2 bars, across 1 riff.");
  });

  it("leaves the input song alone", () => {
    expect(parseRiff(song.riffs[0]).events.map((e) => e.slot)).toEqual([1, 4, 8, 12, 17, 20, 23, 25, 28]);
  });
});

describe("placeNotes", () => {
  it("moves two-digit frets and slides, keeping the frets and the slide's start", () => {
    const r = riff([{ step: 0, s: 0, f: 12 }, { step: 4, s: 1, f: 3, slide: true }, { step: 16, s: 5, f: 0 }]);
    const out = placeNotes(r, [1, 6, 16])!;
    expect(out).not.toBeNull();
    expect(out.notes).toEqual([
      { slot: 1, string: 0, fret: 12 },
      { slot: 6, string: 1, fret: 3, slide: { from: 0 } },
      { slot: 16, string: 5, fret: 0 },
    ]);
    expect(frets(out)).toEqual(frets(r));
  });

  it("puts two notes on one string in neighbouring 16ths (v1 tab text read them as one fret)", () => {
    const r = riff([{ step: 0, s: 2, f: 1 }, { step: 2, s: 2, f: 3 }]);
    const out = placeNotes(r, [0, 1])!;
    expect(out.notes).toEqual([
      { slot: 0, string: 2, fret: 1 },
      { slot: 1, string: 2, fret: 3 },
    ]);
    expect(validateSong({ ...makeSong(TAB), riffs: [{ ...out, id: "r" }] }).ok).toBe(true);
  });

  it("refuses slots that are out of order, outside the riff, or the wrong count", () => {
    const r = riff([{ step: 0, s: 2, f: 0 }, { step: 2, s: 2, f: 2 }]);
    expect(placeNotes(r, [2, 2])).toBeNull();
    expect(placeNotes(r, [0, 32])).toBeNull();
    expect(placeNotes(r, [0])).toBeNull();
  });
});

describe("rewriteSong moving a note onto the downbeat", () => {
  it("moves the first note from step 1 to 0 even with a same-string note right after it", () => {
    // like chorus bar 2 of a real song: 16ths from step 1 on one string; the record has the first on the downbeat
    const song = makeSong(TAB);
    song.riffs[0] = { ...riff([{ step: 1, s: 1, f: 3 }, { step: 2, s: 1, f: 1 }, { step: 3, s: 1, f: 0 }, { step: 16, s: 0, f: 1 }]), id: "r" };
    const fit = {
      riffs: [
        {
          id: "r",
          name: "Riff",
          slots: [0, 2, 3, 16],
          bars: [
            { bar: 0, startSlot: 0, length: 16, chord: "A", before: [1, 2, 3], after: [0, 2, 3], confidence: 1, changed: true, flagged: false, passes: 3 },
            { bar: 1, startSlot: 16, length: 16, chord: "B", before: [0], after: [0], confidence: 1, changed: false, flagged: false, passes: 3 },
          ],
        },
      ],
    };
    const { song: out, report } = rewriteSong(song, fit);
    expect(out.riffs[0].notes.map((n) => [n.slot, n.string, n.fret])).toEqual([
      [0, 1, 3],
      [2, 1, 1],
      [3, 1, 0],
      [16, 0, 1],
    ]);
    expect(report.riffs[0].bars[0]).toMatchObject({ changed: true, flagged: false, before: [1, 2, 3], after: [0, 2, 3] });
    expect(report.riffs[0].bars[0].reason).toBeUndefined();
    expect(validateSong(out, { strict: true }).ok).toBe(true);
  });
});

describe("summaryText", () => {
  it("says what changed and what to check", () => {
    expect(summaryText(0, 4, 0, 0)).toBe("No changes needed in 4 bars.");
    expect(summaryText(3, 10, 2, 1)).toBe("Moved notes in 3 of 10 bars, across 2 riffs. 1 bar was left as written. Check it by ear.");
  });
});
