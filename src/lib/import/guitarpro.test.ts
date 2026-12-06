// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseRiff } from "@/lib/music/tab";
import { validateSong } from "@/lib/song/schema";
import { renderTab } from "@/lib/music/render";
import {
  barTicks,
  bendFromPoints,
  convertScore,
  durationToTicks,
  isScoreFile,
  meterFor,
  loadScore,
  mapDynamic,
  nameChord,
  playOrder,
  ScoreImportError,
  riffNotes,
  scoreToSong,
} from "./guitarpro";
import { BAR_AM, BAR_C, BAR_F, BAR_G, buildMusicXml, bytes, testTune, type XMeasure } from "./__fixtures__/musicxml";

const opts = { source: "test-tune.musicxml", importedAt: "2026-12-05T00:00:00.000Z" };
const convert = (xml: string, extra: Partial<typeof opts & { trackIndex: number }> = {}) =>
  convertScore(loadScore(bytes(xml)), { ...opts, ...extra });

/** Pitch-class helper for nameChord: note names → { pc, weight }. */
const PCS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const notes = (...names: string[]) => names.map((n) => ({ pc: PCS[n[0]] + (n[1] === "#" ? 1 : n[1] === "b" ? -1 : 0), weight: 1 }));

describe("helpers", () => {
  it("recognises Guitar Pro and MusicXML file names", () => {
    for (const f of ["a.gp", "a.GP5", "a.gp3", "a.gp4", "a.gpx", "a.gp7", "a.xml", "a.musicxml", "a.mxl"]) expect(isScoreFile(f)).toBe(true);
    for (const f of ["a.pdf", "a.png", "gp.txt"]) expect(isScoreFile(f)).toBe(false);
  });

  it("converts durations to ticks, 24 per quarter, with triplets and 32nds exact", () => {
    expect(durationToTicks(1)).toBe(96);
    expect(durationToTicks(2)).toBe(48);
    expect(durationToTicks(4)).toBe(24);
    expect(durationToTicks(8)).toBe(12);
    expect(durationToTicks(16)).toBe(6);
    expect(durationToTicks(32)).toBe(3);
    expect(durationToTicks(4, 1)).toBe(36); // dotted quarter
    expect(durationToTicks(2, 2)).toBe(84); // double-dotted half
    expect(durationToTicks(8, 0, 3, 2)).toBe(8); // triplet eighth
    expect(durationToTicks(16, 0, 3, 2)).toBe(4); // triplet 16th
    expect(durationToTicks(32, 0, 3, 2)).toBe(2); // triplet 32nd
    expect(durationToTicks(64)).toBe(1.5); // finer than the grid
    expect(durationToTicks(16, 0, 5, 4)).toBeCloseTo(4.8); // quintuplet: finer than the grid
  });

  it("sizes bars by time signature and keeps the meter", () => {
    expect(barTicks(4, 4)).toBe(96);
    expect(barTicks(3, 4)).toBe(72);
    expect(barTicks(6, 8)).toBe(72);
    expect(barTicks(7, 8)).toBe(84);
    expect(barTicks(12, 8)).toBe(144);
    expect(barTicks(5, 16)).toBe(30);
    expect(meterFor(6, 8)).toEqual({ beats: 6, unit: 8 });
    expect(meterFor(3, 32)).toEqual({ beats: 2, unit: 16 }); // 1.5 sixteenths, rounded
    expect(barTicks(3, 32)).toBe(12);
  });

  it("reads alphaTab bend points: the top in semitones, snapped, and a release when it comes back down", () => {
    expect(bendFromPoints(null)).toBeNull();
    expect(bendFromPoints([{ offset: 0, value: 0 }, { offset: 60, value: 0 }])).toBeNull();
    expect(bendFromPoints([{ offset: 0, value: 0 }, { offset: 30, value: 4 }])).toEqual({ amount: 2 });
    expect(bendFromPoints([{ offset: 0, value: 0 }, { offset: 15, value: 2 }, { offset: 60, value: 2 }])).toEqual({ amount: 1 });
    expect(bendFromPoints([{ offset: 0, value: 0 }, { offset: 30, value: 4 }, { offset: 30, value: 4 }, { offset: 60, value: 0 }])).toEqual({ amount: 2, release: true });
    expect(bendFromPoints([{ offset: 0, value: 0 }, { offset: 60, value: 1 }])).toEqual({ amount: 0.5 }); // quarter tone
    expect(bendFromPoints([{ offset: 0, value: 0 }, { offset: 60, value: 3 }])).toEqual({ amount: 1.5 });
    expect(bendFromPoints([{ offset: 0, value: 0 }, { offset: 60, value: 8 }])).toEqual({ amount: 2 }); // two tones → 2
  });

  it("maps alphaTab dynamics to song dynamics", () => {
    expect(mapDynamic(0)).toBe("pp"); // PPP
    expect(mapDynamic(1)).toBe("pp");
    expect(mapDynamic(2)).toBe("p");
    expect(mapDynamic(3)).toBe("mp");
    expect(mapDynamic(4)).toBe("mf");
    expect(mapDynamic(5)).toBe("f");
    expect(mapDynamic(6)).toBe("ff");
    expect(mapDynamic(7)).toBe("ff"); // FFF
    expect(mapDynamic(9)).toBe("pp"); // PPPPP
    expect(mapDynamic(12)).toBe("ff"); // FFFFF
    expect(mapDynamic(undefined)).toBe("mf");
  });

  it("names chords from pitch classes", () => {
    expect(nameChord(notes("A", "E", "A", "C", "E"), PCS.A)).toBe("Am");
    expect(nameChord(notes("F", "A", "C", "F"), PCS.F)).toBe("F");
    expect(nameChord(notes("G", "B", "D", "G", "A"), PCS.G)).toBe("G"); // a passing A doesn't spoil it
    expect(nameChord(notes("C", "E", "G", "C"), PCS.C)).toBe("C");
    expect(nameChord(notes("G", "B", "D", "F"), PCS.G)).toBe("G7");
    expect(nameChord(notes("A", "C", "E", "G"), PCS.A)).toBe("Am7");
    expect(nameChord(notes("C", "E", "A"), PCS.A)).toBe("Am"); // the bass breaks a tie between C6-ish and Am
    expect(nameChord(notes("E", "B"), PCS.E)).toBe("E5");
    expect(nameChord(notes("C", "D"), PCS.C)).toBeNull();
    expect(nameChord(notes("A#", "D", "F"), PCS.A + 1, true)).toBe("Bb");
    expect(nameChord([], undefined)).toBeNull();
  });

  it("expands repeats and alternate endings", () => {
    const bar = (o: Partial<{ isRepeatStart: boolean; repeatCount: number; alternateEndings: number }> = {}) => ({
      isRepeatStart: false,
      repeatCount: 0,
      alternateEndings: 0,
      ...o,
    });
    expect(playOrder([bar(), bar({ isRepeatStart: true }), bar({ repeatCount: 2 }), bar()]).map((s) => s.index)).toEqual([0, 1, 2, 1, 2, 3]);
    // |: 0 1 [1. 2 :] [2. 3] 4
    const order = playOrder([
      bar({ isRepeatStart: true }),
      bar(),
      bar({ alternateEndings: 1, repeatCount: 2 }),
      bar({ alternateEndings: 2 }),
      bar(),
    ]);
    expect(order.map((s) => s.index)).toEqual([0, 1, 2, 0, 1, 3, 4]);
    expect(order.map((s) => s.iteration)).toEqual([0, 0, 0, 1, 1, 1, 0]);
  });
});

describe("riffNotes", () => {
  it("writes each note as data, sorted by tick then string, bends included", () => {
    expect(riffNotes([{ slot: 12, row: 2, fret: 7, slide: false, bend: { amount: 1, release: true } }], 24)).toEqual([
      { slot: 12, string: 2, fret: 7, bend: { amount: 1, release: true } },
    ]);
    expect(riffNotes([{ slot: 4, row: 0, fret: 0, slide: false }, { slot: 0, row: 5, fret: 3, slide: false }], 8)).toEqual([
      { slot: 0, string: 5, fret: 3 },
      { slot: 4, string: 0, fret: 0 },
    ]);
  });

  it("keeps every note on one string in neighbouring 16ths, two-digit frets included", () => {
    const notes = riffNotes(
      [
        { slot: 0, row: 0, fret: 12, slide: false },
        { slot: 1, row: 0, fret: 9, slide: false }, // v1 rows: on the "2" of 12, dropped
        { slot: 2, row: 0, fret: 15, slide: false },
        { slot: 5, row: 0, fret: 3, slide: false },
        { slot: 6, row: 0, fret: 2, slide: false }, // v1 rows: "32" read as fret 32, dropped
        { slot: 7, row: 0, fret: 15, slide: false }, // a two-digit fret on the last slot
      ],
      8,
    );
    expect(notes.map((n) => [n.slot, n.fret])).toEqual([
      [0, 12],
      [1, 9],
      [2, 15],
      [5, 3],
      [6, 2],
      [7, 15],
    ]);
  });

  it("starts a slide from the last fret on that string", () => {
    expect(riffNotes([{ slot: 0, row: 0, fret: 3, slide: false }, { slot: 2, row: 0, fret: 5, slide: true }, { slot: 3, row: 1, fret: 2, slide: true }], 4)).toEqual([
      { slot: 0, string: 0, fret: 3 },
      { slot: 2, string: 0, fret: 5, slide: { from: 3 } },
      { slot: 3, string: 1, fret: 2, slide: { from: 0 } },
    ]);
  });
});

describe("scoreToSong with same-string notes in neighbouring 16ths", () => {
  it("imports every note and warns about none being left out", () => {
    const run: XMeasure = {
      notes: [1, 3, 12, 10, 12, 10, 8, 10, 1, 3, 1, 0, 3, 1, 0, 1].map((fret) => ({ s: 0, fret, dur: 3, type: "16th" as const })),
    };
    const { song, warnings } = convert(buildMusicXml({ title: "Run", tempo: 90, parts: [{ name: "Guitar", measures: [run] }] }));
    const r = validateSong(song, { strict: true });
    expect(r.ok ? [] : r.errors).toEqual([]);
    expect(song.riffs[0].notes.map((n) => [n.slot, n.string, n.fret])).toEqual(
      [1, 3, 12, 10, 12, 10, 8, 10, 1, 3, 1, 0, 3, 1, 0, 1].map((fret, k) => [k * 6, 0, fret]),
    );
    expect(warnings.some((w) => /left out|too close/.test(w))).toBe(false);
  });
});

describe("scoreToSong on an original MusicXML tune", () => {
  const conv = convert(testTune());
  const { song } = conv;
  const riff = song.riffs[0];

  it("passes the strict import checks", () => {
    const r = validateSong(song, { strict: true });
    expect(r.ok ? [] : r.errors).toEqual([]);
  });

  it("reads meta from the file", () => {
    expect(song.meta).toMatchObject({
      title: "Test Tune",
      artist: "Nobody",
      instrument: "acoustic",
      capo: 1,
      bpm: 80,
      tuning: ["E", "A", "D", "G", "B", "E"],
      source: "test-tune.musicxml",
      difficulty: 3,
    });
    expect(song.meta.estimated).toEqual(expect.arrayContaining(["categories", "difficulty", "chords"]));
    expect(conv.info).toMatchObject({ bars: 4, timeSignature: "4/4", tempo: 80 });
    expect(song.meta).toMatchObject({ timeSignature: { beats: 4, unit: 4 }, ticksPerBeat: 24 });
    expect(song.formatVersion).toBe(3);
  });

  it("deduplicates the repeated bars into one riff played twice", () => {
    expect(song.riffs).toHaveLength(1);
    expect(song.arrangement).toEqual([
      { riffId: "verse", dynamic: "mf" },
      { riffId: "verse", dynamic: "mf" },
    ]);
  });

  it("names the chords per bar and builds their shapes", () => {
    expect(riff.chords).toEqual([
      { name: "Am", slot: 0 },
      { name: "F", slot: 96 },
      { name: "G", slot: 192 },
      { name: "C", slot: 288 },
    ]);
    expect(riff.length).toBe(384);
    expect(riff.timeSignature).toBeUndefined();
    expect(song.chords.Am.frets).toEqual([0, 1, 2, 2, 0, null]);
    expect(song.chords.C.frets).toEqual([0, 1, 0, 2, 3, null]);
    expect(riff.name).toBe("Verse · Am F G C");
  });

  it("puts every note on its exact tick, triplets included", () => {
    const parsed = parseRiff(riff);
    const at = (slot: number) => parsed.events.find((e) => e.slot === slot)?.notes.map((n) => `${n.s}:${n.f}${n.slide ? "/" : ""}`);
    // bar 1: eighth notes every 12 ticks
    expect(parsed.events.filter((e) => e.slot < 96).map((e) => e.slot)).toEqual([0, 12, 24, 36, 48, 60, 72, 84]);
    // bar 2: the dotted quarter on fret 13 at tick 96 + 48, the next eighth 36 ticks later
    expect(at(144)).toEqual(["0:13"]);
    expect(at(180)).toEqual(["1:1"]);
    // bar 3: slide 3 → 5, then an 8th-note triplet exactly on 216, 224, 232
    expect(at(192)).toEqual(["0:3"]);
    expect(at(204)).toEqual(["0:5/"]);
    expect([at(216), at(224), at(232)]).toEqual([["3:0"], ["2:0"], ["1:0"]]);
    expect(at(240)).toEqual(["5:3"]);
    expect(parsed.total).toBe(384);
  });

  it("builds lyric lines from the verses and links them to riff passes", () => {
    expect(song.sections.map((s) => s.name)).toEqual(["Verse 1", "Verse 2"]);
    const [first, second] = song.sections;
    expect(first.lines[0]).toEqual({
      chords: [
        { name: "Am", pos: 0 },
        { name: "F", pos: 5 },
      ],
      lyric: "la la",
      riffId: "verse",
      pass: 0,
      fromSlot: 0,
      toSlot: 192,
    });
    expect(first.lines[1]).toMatchObject({ lyric: "", pass: 0, fromSlot: 192, toSlot: 384 });
    expect(second.lines[0]).toMatchObject({ lyric: "lo lo", pass: 1, fromSlot: 0, toSlot: 192 });
  });

  it("keeps triplets exact (no rounding warning) and warns about generated chords", () => {
    expect(conv.warnings.some((w) => /triplet|rounded|nearest/.test(w))).toBe(false);
    expect(conv.warnings.some((w) => w.startsWith("Chord names were worked out"))).toBe(true);
    expect(conv.warnings.some((w) => w.startsWith("Chord shapes were built"))).toBe(true);
  });

  it("scoreToSong returns the same song", () => {
    expect(scoreToSong(loadScore(bytes(testTune())), opts)).toEqual(song);
  });
});

describe("scoreToSong edge cases", () => {
  it("picks the acoustic guitar track and says so", () => {
    const measures: XMeasure[] = [BAR_AM, BAR_F, BAR_G, BAR_C];
    const xml = testTune({
      parts: [
        { name: "Lead Synth", measures: [BAR_C, BAR_C, BAR_C, BAR_C] },
        { name: "Acoustic Guitar", measures },
      ],
    });
    const conv = convert(xml);
    expect(conv.track).toMatchObject({ index: 1, name: "Acoustic Guitar", total: 2 });
    expect(conv.warnings[0]).toBe("Used track 'Acoustic Guitar' (2 of 2)");
    expect(conv.song.riffs[0].chords[0].name).toBe("Am");
    // an explicit track index wins
    expect(convert(xml, { trackIndex: 0 }).song.riffs[0].chords[0].name).toBe("C");
  });

  it("splits riffs every 4 bars without markers and maps dynamics", () => {
    const bare = (m: XMeasure): XMeasure => ({ ...m, notes: m.notes.map((n) => ({ ...n, lyric: undefined })) });
    const xml = buildMusicXml({
      title: "Dyn",
      tempo: 100,
      parts: [
        {
          name: "Guitar",
          measures: [{ ...bare(BAR_AM), dynamic: "p" }, BAR_F, BAR_G, BAR_C, { ...BAR_C, dynamic: "ff" }, BAR_G, BAR_F, bare(BAR_AM)],
        },
      ],
    });
    const { song, warnings } = convert(xml);
    expect(validateSong(song, { strict: true }).ok).toBe(true);
    expect(song.riffs.map((r) => r.id)).toEqual(["part-1", "part-2"]);
    expect(song.arrangement.map((a) => a.dynamic)).toEqual(["p", "ff"]);
    // no lyrics: one instrumental line per pass, covering the whole riff
    expect(song.sections.flatMap((s) => s.lines).map((l) => [l.pass, l.lyric, l.fromSlot, l.toSlot])).toEqual([
      [0, "", 0, 384],
      [1, "", 0, 384],
    ]);
    expect(song.meta.artist).toBe("Unknown artist");
    expect(song.meta.estimated).toContain("artist");
    expect(warnings.some((w) => w.startsWith("Used track"))).toBe(false);
  });

  it("splits riffs where the meter changes: three bars of 3/4, then a 5/8 bar with its own timeSignature", () => {
    const waltz: XMeasure = {
      time: [3, 4],
      notes: [
        { s: 4, fret: 0, dur: 12, type: "quarter" },
        { s: 2, fret: 2, dur: 12, type: "quarter" },
        { s: 1, fret: 1, dur: 12, type: "quarter" },
      ],
    };
    const five: XMeasure = {
      time: [5, 8],
      notes: [
        { s: 4, fret: 0, dur: 6, type: "eighth" },
        { s: 2, fret: 2, dur: 6, type: "eighth" },
        { s: 1, fret: 1, dur: 6, type: "eighth" },
        { s: 2, fret: 2, dur: 6, type: "eighth" },
        { s: 1, fret: 1, dur: 6, type: "eighth" },
      ],
    };
    const xml = buildMusicXml({ title: "Odd", tempo: 90, parts: [{ name: "Guitar", measures: [waltz, waltz, waltz, { ...five }] }] });
    const { song, warnings } = convert(xml);
    const r = validateSong(song, { strict: true });
    expect(r.ok ? [] : r.errors).toEqual([]);
    expect(song.meta.timeSignature).toEqual({ beats: 3, unit: 4 });
    expect(song.riffs.map((x) => [x.length, x.timeSignature])).toEqual([
      [216, undefined], // three 3/4 bars of 72 ticks, in the song's meter
      [60, { beats: 5, unit: 8 }], // one 5/8 bar, no padding
    ]);
    expect(song.riffs[1].notes.map((n) => n.slot)).toEqual([0, 12, 24, 36, 48]);
    expect(warnings).toContain("The time signature changes (3/4, 5/8); parts were split where it changes");
    expect(warnings.some((w) => w.includes("rests were added"))).toBe(false);
  });

  it("takes chord names and diagrams from the file when it has them", () => {
    const bar1: XMeasure = {
      notes: BAR_AM.notes.map((n, i) =>
        i === 0 ? { ...n, harmony: { root: "A", kind: "minor", frame: [0, 1, 2, 2, 0, null] } } : i === 4 ? { ...n, harmony: { root: "C", kind: "major" } } : n,
      ),
    };
    const xml = buildMusicXml({ title: "Named", tempo: 90, parts: [{ name: "Guitar", measures: [bar1, BAR_C] }] });
    const { song, warnings } = convert(xml);
    const r = validateSong(song, { strict: true });
    expect(r.ok ? [] : r.errors).toEqual([]);
    // Am at tick 0, C at tick 48; bar 2 has no symbol, so C carries on
    expect(song.riffs[0].chords).toEqual([
      { name: "Am", slot: 0 },
      { name: "C", slot: 48 },
    ]);
    expect(song.riffs[0].length).toBe(192);
    expect(song.chords.Am).toEqual({ frets: [0, 1, 2, 2, 0, null], fingers: [0, 0, 0, 0, 0, 0] });
    expect(warnings.some((w) => w.startsWith("Chord names were worked out"))).toBe(false);
    expect(warnings.some((w) => w.startsWith("Chord shapes were built"))).toBe(true); // C had no diagram
  });

  it("converts a 6/8 score with 8th and 16th triplets and bends exactly", () => {
    // Original two-bar exercise in 6/8 at quarter = 90 (dotted quarter = 60). Divisions: 12 per quarter.
    const e8 = (s: number, fret: number, extra: Partial<XMeasure["notes"][number]> = {}) => ({ s, fret, dur: 6, type: "eighth" as const, ...extra });
    const bar1: XMeasure = {
      time: [6, 8],
      notes: [
        e8(5, 0),
        e8(3, 2),
        e8(2, 0),
        // three 16th-note triplets in the time of one eighth
        { s: 1, fret: 0, dur: 2, type: "16th", triplet: true },
        { s: 1, fret: 1, dur: 2, type: "16th", triplet: true },
        { s: 1, fret: 3, dur: 2, type: "16th", triplet: true },
        e8(2, 2),
        e8(2, 7, { bend: { alter: 2, release: true } }),
      ],
    };
    const bar2: XMeasure = {
      notes: [
        // 8th-note triplets: three in the time of two eighths
        { s: 3, fret: 2, dur: 4, type: "eighth", triplet: true },
        { s: 2, fret: 2, dur: 4, type: "eighth", triplet: true },
        { s: 1, fret: 3, dur: 4, type: "eighth", triplet: true },
        e8(1, 5),
        { s: 1, fret: 8, dur: 18, type: "quarter", dot: true, bend: { alter: 1 } },
      ],
    };
    const conv = convert(buildMusicXml({ title: "Six Eight Study", artist: "Nobody", tempo: 90, parts: [{ name: "Guitar", measures: [bar1, bar2] }] }));
    const { song, warnings } = conv;
    const r = validateSong(song, { strict: true });
    expect(r.ok ? [] : r.errors).toEqual([]);
    expect(song.meta).toMatchObject({ bpm: 90, timeSignature: { beats: 6, unit: 8 }, ticksPerBeat: 24 });
    expect(conv.info.timeSignature).toBe("6/8");
    const riff = song.riffs[0];
    expect(riff.length).toBe(144); // two bars of 72
    expect(riff.timeSignature).toBeUndefined(); // the song's own meter
    expect(riff.notes.map((n) => n.slot)).toEqual([0, 12, 24, 36, 40, 44, 48, 60, 72, 80, 88, 96, 108]);
    expect(riff.notes.find((n) => n.slot === 60)).toEqual({ slot: 60, string: 2, fret: 7, bend: { amount: 2, release: true } });
    expect(riff.notes.find((n) => n.slot === 108)).toEqual({ slot: 108, string: 1, fret: 8, bend: { amount: 1 } });
    expect(warnings.some((w) => /rounded|nearest|finer/.test(w))).toBe(false);
    // the tab shows the bends, the triplets at their own density and the bar line
    const tab = renderTab({ ...riff, timeSignature: song.meta.timeSignature });
    expect(tab.rows[2]).toContain("7b(9)r");
    expect(tab.rows[1]).toContain("013");
    expect(tab.rows[1]).toContain("8b(9)"); // a one-semitone bend from fret 8 sounds like fret 9
    expect(tab.rows[0].split("|")).toHaveLength(3);
    // the player counts 6/8 in eighths and clicks the dotted quarter
    const parsed = parseRiff(riff, song.meta.timeSignature);
    expect(parsed.barTicks).toBe(72);
  });

  it("rejects bytes that are not a score", () => {
    expect(() => loadScore(bytes("not a score"))).toThrow(ScoreImportError);
  });
});
