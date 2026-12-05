import { describe, expect, it } from "vitest";
import { parseRiff } from "@/lib/music/tab";
import { validateSong, type Riff } from "@/lib/song/schema";
import { gridRows, makeOnsets, makeSong, makeSync } from "./__fixtures__/song";
import { fitRhythm, recordClock } from "./fit";
import { placeNotes, rewriteSong, summaryText } from "./rewrite";

const TAB: [number[], number[]] = [
  [1, 4, 8, 12],
  [1, 4, 7, 9, 12],
];
const REAL = [0, 4, 8, 12, 16, 20, 24, 26, 28];

const frets = (r: Riff) => parseRiff(r).events.map((e) => e.notes.map((n) => `${n.s}:${n.f}:${n.slide}`).join(","));

const riff = (rows: string[], slots = [16, 16]): Riff => ({
  id: "t",
  name: "T",
  rows,
  chords: [
    { name: "A", col: 0 },
    { name: "B", col: 16 },
  ],
  slots,
});

describe("rewriteSong", () => {
  const song = makeSong(TAB);
  const fit = fitRhythm(song, recordClock(song, makeSync())!, makeOnsets(REAL));
  const { song: out, report } = rewriteSong(song, fit);

  it("keeps the song strictly valid, with the same chords, slots, widths and frets", () => {
    expect(validateSong(song, { strict: true }).ok).toBe(true);
    expect(validateSong(out, { strict: true })).toMatchObject({ ok: true });
    const [a, b] = [song.riffs[0], out.riffs[0]];
    expect(b.chords).toEqual(a.chords);
    expect(b.slots).toEqual(a.slots);
    expect(b.rows.map((r) => r.length)).toEqual(a.rows.map((r) => r.length));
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
  it("writes two-digit frets and slides on the grid", () => {
    const r = riff(gridRows(32, [{ step: 0, s: 0, f: 12 }, { step: 4, s: 1, f: 3, slide: true }, { step: 16, s: 5, f: 0 }]));
    const out = placeNotes(r, [1, 6, 16])!;
    expect(out).not.toBeNull();
    expect(out.rows[0].slice(0, 4)).toBe("-12-");
    expect(out.rows[1].slice(4, 8)).toBe("-/3-");
    expect(frets(out)).toEqual(frets(r));
  });

  it("refuses notes that would glue into a two-digit fret", () => {
    const r = riff(gridRows(32, [{ step: 0, s: 2, f: 0 }, { step: 2, s: 2, f: 2 }]));
    expect(placeNotes(r, [0, 1])).toBeNull();
  });

  it("puts a loosely spaced riff on the strict grid", () => {
    const loose: Riff = { id: "l", name: "L", rows: ["-1---2-|", "-------|", "-------|", "-------|", "-------|", "-------|"], chords: [{ name: "A", col: 0 }], slots: [8] };
    const out = placeNotes(loose, [0, 4])!;
    expect(out.rows[0]).toBe("1---2---|");
    expect(parseRiff(out).events.map((e) => e.slot)).toEqual([0, 4]);
  });
});

describe("rewriteSong with notes that can't move", () => {
  it("moves the notes that fit and keeps a bar when none can", () => {
    // fit wants step 2 → 1, but step 0 holds a note on the same string
    const song = makeSong(TAB);
    song.riffs[0] = riff(gridRows(32, [{ step: 0, s: 2, f: 0 }, { step: 2, s: 2, f: 2 }, { step: 16, s: 0, f: 1 }]));
    song.riffs[0].id = "r";
    const fit = {
      riffs: [
        {
          id: "r",
          name: "Riff",
          slots: [0, 1, 16],
          bars: [
            { bar: 0, startSlot: 0, length: 16, chord: "A", before: [0, 2], after: [0, 1], confidence: 1, changed: true, flagged: false, passes: 3 },
            { bar: 1, startSlot: 16, length: 16, chord: "B", before: [0], after: [0], confidence: 1, changed: false, flagged: false, passes: 3 },
          ],
        },
      ],
    };
    const { song: out, report } = rewriteSong(song, fit);
    expect(out.riffs[0]).toEqual(song.riffs[0]);
    expect(report.riffs[0].bars[0]).toMatchObject({ changed: false, flagged: true, reason: "no_room", wanted: [0, 1], after: [0, 2] });
  });
});

describe("summaryText", () => {
  it("says what changed and what to check", () => {
    expect(summaryText(0, 4, 0, 0)).toBe("No changes needed in 4 bars.");
    expect(summaryText(3, 10, 2, 1)).toBe("Moved notes in 3 of 10 bars, across 2 riffs. 1 bar was left as written. Check it by ear.");
  });
});
