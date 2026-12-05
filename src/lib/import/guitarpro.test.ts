// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseRiff } from "@/lib/music/tab";
import { validateSong } from "@/lib/song/schema";
import {
  barSlots,
  convertScore,
  durationToSlots,
  isScoreFile,
  loadScore,
  mapDynamic,
  nameChord,
  playOrder,
  ScoreImportError,
  scoreToSong,
  writeRows,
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

  it("converts durations to 16th-note slots", () => {
    expect(durationToSlots(1)).toBe(16);
    expect(durationToSlots(2)).toBe(8);
    expect(durationToSlots(4)).toBe(4);
    expect(durationToSlots(8)).toBe(2);
    expect(durationToSlots(16)).toBe(1);
    expect(durationToSlots(4, 1)).toBe(6); // dotted quarter
    expect(durationToSlots(2, 2)).toBe(14); // double-dotted half
    expect(durationToSlots(8, 0, 3, 2)).toBeCloseTo(4 / 3); // triplet eighth
    expect(durationToSlots(32)).toBe(0.5);
  });

  it("sizes bars by time signature", () => {
    expect(barSlots(4, 4)).toBe(16);
    expect(barSlots(3, 4)).toBe(12);
    expect(barSlots(6, 8)).toBe(12);
    expect(barSlots(7, 8)).toBe(14);
    expect(barSlots(5, 16)).toBe(5);
    expect(barSlots(3, 32)).toBe(2); // 1.5, rounded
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

describe("writeRows", () => {
  it("writes one character per slot with a lead-in and closing bar", () => {
    const { rows, dropped } = writeRows([{ slot: 0, row: 5, fret: 3, slide: false }, { slot: 4, row: 0, fret: 0, slide: false }], 8);
    expect(dropped).toBe(0);
    expect(rows[0]).toBe("------0---|");
    expect(rows[5]).toBe("--3-------|");
  });

  it("lets a two-digit fret take two characters and parses back to the right slots", () => {
    const { rows } = writeRows(
      [
        { slot: 0, row: 0, fret: 12, slide: false },
        { slot: 1, row: 1, fret: 10, slide: false },
        { slot: 3, row: 0, fret: 7, slide: false },
      ],
      4,
    );
    expect(rows[0]).toBe("--12-7|");
    expect(rows[1]).toBe("---10-|");
    const parsed = parseRiff({ id: "x", name: "x", rows, chords: [{ name: "A", col: 2 }], slots: [4] });
    expect(parsed.events.map((e) => [e.slot, e.notes.map((n) => `${n.s}:${n.f}`).join(",")])).toEqual([
      [0, "0:12"],
      [1, "1:10"],
      [3, "0:7"],
    ]);
  });

  it("allows a two-digit fret on the last slot", () => {
    const { rows } = writeRows([{ slot: 3, row: 0, fret: 15, slide: false }], 4);
    expect(rows[0]).toBe("-----15");
    expect(rows[1]).toBe("------|");
  });

  it("starts a fret right after a two-digit fret, and drops notes that can't be written", () => {
    const { rows, dropped } = writeRows(
      [
        { slot: 0, row: 0, fret: 12, slide: false },
        { slot: 1, row: 0, fret: 9, slide: false }, // would land on the "2" of 12
        { slot: 2, row: 0, fret: 15, slide: false }, // "1215" reads as 12 then 15
        { slot: 5, row: 0, fret: 3, slide: false },
        { slot: 6, row: 0, fret: 2, slide: false }, // adjacent 16ths after a one-digit fret: "32" would read as 32
      ],
      8,
    );
    expect(dropped).toBe(2);
    expect(rows[0]).toBe("--1215-3--|");
    const parsed = parseRiff({ id: "x", name: "x", rows, chords: [{ name: "A", col: 2 }], slots: [8] });
    expect(parsed.events.map((e) => [e.slot, e.notes[0].f])).toEqual([
      [0, 12],
      [2, 15],
      [5, 3],
    ]);
  });

  it("writes a slide marker before the target fret", () => {
    const { rows } = writeRows([{ slot: 0, row: 0, fret: 3, slide: false }, { slot: 2, row: 0, fret: 5, slide: true }], 4);
    expect(rows[0]).toBe("--3/5-|");
    const parsed = parseRiff({ id: "x", name: "x", rows, chords: [{ name: "G", col: 2 }], slots: [4] });
    expect(parsed.events[1].notes[0]).toMatchObject({ f: 5, slide: true, from: 3 });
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
      { name: "Am", col: 2 },
      { name: "F", col: 18 },
      { name: "G", col: 34 },
      { name: "C", col: 50 },
    ]);
    expect(riff.slots).toEqual([16, 16, 16, 16]);
    expect(song.chords.Am.frets).toEqual([0, 1, 2, 2, 0, null]);
    expect(song.chords.C.frets).toEqual([0, 1, 0, 2, 3, null]);
    expect(riff.name).toBe("Verse · Am F G C");
  });

  it("puts every note on its exact 16th-note slot", () => {
    const parsed = parseRiff(riff);
    const at = (slot: number) => parsed.events.find((e) => e.slot === slot)?.notes.map((n) => `${n.s}:${n.f}${n.slide ? "/" : ""}`);
    // bar 1: eighth notes on even slots
    expect(parsed.events.filter((e) => e.slot < 16).map((e) => e.slot)).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);
    // bar 2: the dotted quarter on fret 13 at slot 24, the next eighth 6 slots later
    expect(at(24)).toEqual(["0:13"]);
    expect(at(30)).toEqual(["1:1"]);
    // bar 3: slide 3 → 5, then a triplet rounded to slots 36, 37, 39
    expect(at(32)).toEqual(["0:3"]);
    expect(at(34)).toEqual(["0:5/"]);
    expect([at(36), at(37), at(39)]).toEqual([["3:0"], ["2:0"], ["1:0"]]);
    expect(at(40)).toEqual(["5:3"]);
    expect(parsed.total).toBe(64);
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
      toSlot: 32,
    });
    expect(first.lines[1]).toMatchObject({ lyric: "", pass: 0, fromSlot: 32, toSlot: 64 });
    expect(second.lines[0]).toMatchObject({ lyric: "lo lo", pass: 1, fromSlot: 0, toSlot: 32 });
  });

  it("warns about rounded triplets and generated chords", () => {
    expect(conv.warnings).toContain("2 triplet notes were rounded to the nearest 16th note");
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
      [0, "", 0, 64],
      [1, "", 0, 64],
    ]);
    expect(song.meta.artist).toBe("Unknown artist");
    expect(song.meta.estimated).toContain("artist");
    expect(warnings.some((w) => w.startsWith("Used track"))).toBe(false);
  });

  it("pads odd-length parts to the beat in 3/4 and 5/8", () => {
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
    expect(song.riffs[0].slots.reduce((a, b) => a + b, 0)).toBe(48); // 12 + 12 + 12 + 10 → padded to 48
    expect(warnings.some((w) => w.includes("rests were added"))).toBe(true);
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
    // Am at slot 0, C at slot 8; bar 2 has no symbol, so C carries on
    expect(song.riffs[0].chords).toEqual([
      { name: "Am", col: 2 },
      { name: "C", col: 10 },
    ]);
    expect(song.riffs[0].slots).toEqual([8, 24]);
    expect(song.chords.Am).toEqual({ frets: [0, 1, 2, 2, 0, null], fingers: [0, 0, 0, 0, 0, 0] });
    expect(warnings.some((w) => w.startsWith("Chord names were worked out"))).toBe(false);
    expect(warnings.some((w) => w.startsWith("Chord shapes were built"))).toBe(true); // C had no diagram
  });

  it("rejects bytes that are not a score", () => {
    expect(() => loadScore(bytes("not a score"))).toThrow(ScoreImportError);
  });
});
