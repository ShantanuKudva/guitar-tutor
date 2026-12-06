// @vitest-environment node
import { describe, expect, it } from "vitest";
import { seedSong } from "@/lib/music/fixtures";
import type { Song } from "@/lib/song/schema";
import {
  alignSong,
  alignTokens,
  foldTempo,
  normalizeWords,
  orderedLines,
  snapBeats,
  suggestedBpm,
  wordIndexAt,
  wordSimilarity,
  type AnalysisWord,
} from "./align";

/*
 * Synthetic songs only. One riff of 16 slots (one bar); every line is one pass of it.
 * At 60 bpm a slot is 0.25 s, so line i starts at 4·i seconds in the app.
 */
function makeSong(sections: { name: string; lines: string[] }[], bpm = 60): Song {
  const passes = sections.reduce((n, s) => n + s.lines.length, 0);
  let pass = 0;
  return {
    ...seedSong,
    meta: { ...seedSong.meta, bpm },
    chords: { C: { frets: [0, 1, 0, 2, 3, null], fingers: [0, 1, 0, 2, 3, 0] } },
    riffs: [{ id: "r", name: "Riff", length: 16, chords: [{ name: "C", slot: 0 }], notes: [] }],
    arrangement: Array.from({ length: passes }, () => ({ riffId: "r", dynamic: "mf" as const })),
    sections: sections.map((s) => ({
      name: s.name,
      lines: s.lines.map((lyric) => ({ chords: [], lyric, riffId: "r", pass: pass++, fromSlot: 0, toSlot: 16 })),
    })),
  };
}

/** Words sung at `starts[i]`, 0.4 s apart. Lines with a null start aren't sung. */
function sing(lines: (string | null)[], starts: number[]): AnalysisWord[] {
  const out: AnalysisWord[] = [];
  lines.forEach((text, i) => {
    if (!text) return;
    text.split(" ").forEach((w, k) => out.push({ w, start: starts[i] + 0.4 * k, end: starts[i] + 0.4 * k + 0.3 }));
  });
  return out;
}

const analysis = (words: AnalysisWord[], extra: Partial<{ tempo: number; beats: number[]; duration: number }> = {}) => ({
  duration: 120,
  tempo: 60,
  beats: [],
  words,
  ...extra,
});

const VERSE = ["walking down the river road", "counting every stone I see", "paper boats and broken oars", "carry all the light to me"];
const CHORUS = ["oh the morning comes again", "singing over hill and sea"];

describe("normalizeWords", () => {
  it("lowercases, strips punctuation and accents, and joins contractions", () => {
    expect(normalizeWords("Don't  STOP, café-au-lait! I’m “here”")).toEqual(["dont", "stop", "cafe", "au", "lait", "im", "here"]);
  });
  it("fuzzy-matches longer words but not short ones", () => {
    expect(wordSimilarity("nothin", "nothing")).toBeGreaterThan(0.8);
    expect(wordSimilarity("the", "they")).toBe(0);
    expect(wordSimilarity("you", "you")).toBe(1);
  });
});

describe("alignTokens", () => {
  it("skips filler words in the transcript", () => {
    const lyric = ["hello", "darkness", "friend"].map((text) => ({ text }));
    const t = ["um", "hello", "yeah", "darkness", "my", "old", "friend"].map((text, i) => ({ text, start: i, end: i + 0.5 }));
    expect(alignTokens(lyric, t)).toEqual([1, 3, 6]);
  });
});

describe("alignSong", () => {
  it("places every line exactly when the record matches the sheet", () => {
    const song = makeSong([{ name: "Verse", lines: VERSE }]);
    const starts = [10, 14, 18, 22];
    const { sync, report } = alignSong(song, analysis(sing(VERSE, starts)), { createdAt: "2026-01-01T00:00:00.000Z" });
    expect(sync.version).toBe(1);
    expect(sync.createdAt).toBe("2026-01-01T00:00:00.000Z");
    expect(sync.lines.map((l) => [l.section, l.line])).toEqual([
      [0, 0],
      [0, 1],
      [0, 2],
      [0, 3],
    ]);
    sync.lines.forEach((l, i) => expect(l.start).toBeCloseTo(starts[i] - 0.15, 2));
    expect(report.lines.map((l) => l.drift)).toEqual([9.85, 9.85, 9.85, 9.85]);
    expect(report.lines.every((l) => l.confidence === 1 && !l.flagged)).toBe(true);
    expect(report.lines[0].lyricPreview).toBe("walking down the river");
    expect(report.summary.flagged).toBe(0);
    expect(report.summary.score).toBe(100);
    expect(report.summary.text).toBe("Record is 60 bpm, song is 60. Average drift 9.8 s. Every line was found.");
  });

  it("ignores filler words and ad-libs between lyric words", () => {
    const song = makeSong([{ name: "Verse", lines: VERSE }]);
    const words = sing(VERSE, [5, 9, 13, 17]);
    words.splice(0, 0, { w: "Yeah,", start: 3, end: 3.2 }, { w: "uh", start: 3.5, end: 3.6 });
    words.splice(8, 0, { w: "ooh", start: 8.5, end: 8.8 });
    const { sync, report } = alignSong(song, analysis(words));
    expect(sync.lines.map((l) => l.start)).toEqual([4.85, 8.85, 12.85, 16.85]);
    expect(report.summary.flagged).toBe(0);
  });

  it("interpolates and flags a line the singer skipped", () => {
    const song = makeSong([{ name: "Verse", lines: VERSE }]);
    const { sync, report } = alignSong(song, analysis(sing([VERSE[0], null, VERSE[2], VERSE[3]], [0, 4, 8, 12])));
    expect(report.lines[1]).toMatchObject({ flagged: true, confidence: 0, status: "missing" });
    // halfway between the neighbours, by slot
    expect(sync.lines[1].start).toBeCloseTo((sync.lines[0].start + sync.lines[2].start) / 2, 1);
    expect(report.summary.flagged).toBe(1);
    expect(report.summary.text).toContain("1 line needs a check.");
  });

  it("maps a repeated chorus to each pass in order", () => {
    const song = makeSong([
      { name: "Chorus 1", lines: CHORUS },
      { name: "Verse", lines: VERSE.slice(0, 2) },
      { name: "Chorus 2", lines: CHORUS },
    ]);
    const sung = [...CHORUS, ...VERSE.slice(0, 2), ...CHORUS];
    const starts = [2, 6.5, 11, 15.5, 20, 24.5];
    const { sync, report } = alignSong(song, analysis(sing(sung, starts)));
    sync.lines.forEach((l, i) => expect(l.start).toBeCloseTo(starts[i] - 0.15, 2));
    expect(sync.lines.map((l) => l.section)).toEqual([0, 0, 1, 1, 2, 2]);
    expect(report.summary.flagged).toBe(0);
  });

  it("picks the right chorus copy when the record repeats it more often than the sheet", () => {
    // sheet: chorus, verse, chorus; record: chorus, verse, chorus, chorus (an extra repeat at the end)
    const song = makeSong(
      [
        { name: "Chorus 1", lines: CHORUS },
        { name: "Verse", lines: VERSE },
        { name: "Chorus 2", lines: CHORUS },
      ],
      60,
    );
    const sung = [...CHORUS, ...VERSE, ...CHORUS, ...CHORUS];
    const starts = sung.map((_, i) => i * 4);
    const { sync, report } = alignSong(song, analysis(sing(sung, starts)));
    // the second chorus belongs right after the verse (app 24 s), not at the extra repeat (32 s)
    expect(sync.lines[6].start).toBeCloseTo(24 - 0.15, 2);
    expect(sync.lines[7].start).toBeCloseTo(28 - 0.15, 2);
    expect(report.summary.flagged).toBe(0);
  });

  it("places instrumental lines by the music: intro at the first beat, a break between its neighbours", () => {
    const song = makeSong([
      { name: "Intro", lines: ["", ""] },
      { name: "Verse", lines: VERSE.slice(0, 2) },
      { name: "Solo", lines: [""] },
      { name: "Verse 2", lines: VERSE.slice(2) },
    ]);
    const lines: (string | null)[] = [null, null, VERSE[0], VERSE[1], null, VERSE[2], VERSE[3]];
    const starts = [0, 0, 10, 14, 0, 22, 26];
    const { sync, report } = alignSong(song, analysis(sing(lines, starts), { beats: [1.5, 2.5, 3.5] }));
    // the opening intro line is written, at the first beat; the second intro line and the solo are not
    expect(sync.lines.map((l) => `${l.section}:${l.line}`)).toEqual(["0:0", "1:0", "1:1", "3:0", "3:1"]);
    expect(sync.lines[0].start).toBe(1.5);
    // the report still lists them, placed by slot between their neighbours
    const intro2 = report.lines[1];
    expect(intro2).toMatchObject({ status: "instrumental", flagged: false });
    expect(intro2.recordStart).toBeCloseTo((1.5 + 9.85) / 2, 2);
    expect(report.lines[4].recordStart).toBeCloseTo((13.85 + 21.85) / 2, 2);
    expect(report.lines.filter((l) => l.status === "instrumental")).toHaveLength(3);
    expect(report.lines.filter((l) => l.flagged)).toHaveLength(0);
  });

  it("doesn't squeeze a sung line when the singer stops before the guitar does", () => {
    // Each line is one bar (4 s at 60 bpm). The singer finishes line 1 after 1.9 s, then a break bar.
    // Pinning the break to the last word's end (old behaviour) made line 1 last 1.9 s instead of 4 s.
    const song = makeSong([
      { name: "Verse", lines: VERSE.slice(0, 2) },
      { name: "Break", lines: [""] },
      { name: "Verse 2", lines: VERSE.slice(2, 4) },
    ]);
    const { sync, report } = alignSong(song, analysis(sing([VERSE[0], VERSE[1], null, VERSE[2], VERSE[3]], [0, 4, 0, 12, 16])));
    expect(sync.lines.some((l) => l.section === 1)).toBe(false);
    // line 2 ("counting…") runs from its start to the next written line: two bars (itself + the break)
    const i = sync.lines.findIndex((l) => l.section === 0 && l.line === 1);
    const span = sync.lines[i + 1].start - sync.lines[i].start;
    expect(span).toBeCloseTo(8, 1);
    expect(report.lines[2]).toMatchObject({ status: "instrumental" });
    expect(report.lines[2].recordStart).toBeCloseTo(7.85, 1);
  });

  it("sets end only for a sung last line, never shorter than its bars", () => {
    const song = makeSong([{ name: "Verse", lines: VERSE.slice(0, 3) }]);
    const { sync } = alignSong(song, analysis(sing(VERSE.slice(0, 3), [0, 4, 8]), { duration: 30 }));
    // last line starts 7.85; its last word ends at 8 + 0.4·3 + 0.3 = 9.5; one bar at the record's 60 bpm → 11.85
    expect(sync.end).toBeCloseTo(11.85, 1);
    const outro = makeSong([{ name: "Verse", lines: [...VERSE.slice(0, 3), ""] }]);
    expect(alignSong(outro, analysis(sing(VERSE.slice(0, 3), [0, 4, 8]), { duration: 30 })).sync.end).toBeUndefined();
  });

  it("starts an intro at 0 when there is no early beat", () => {
    const song = makeSong([
      { name: "Intro", lines: [""] },
      { name: "Verse", lines: VERSE },
    ]);
    const { sync } = alignSong(song, analysis(sing([null, ...VERSE], [0, 8, 12, 16, 20])));
    expect(sync.lines[0].start).toBe(0);
  });

  it("interpolates and flags a line matched below 40%", () => {
    const song = makeSong([{ name: "Verse", lines: VERSE }]);
    // only "stone" of line 2 is heard (1 of 5 words)
    const words = sing([VERSE[0], "stone", VERSE[2], VERSE[3]], [0, 5, 8, 12]);
    const { sync, report } = alignSong(song, analysis(words));
    expect(report.lines[1]).toMatchObject({ flagged: true, status: "interpolated" });
    expect(report.lines[1].confidence).toBeCloseTo(1 / 5, 2);
    expect(sync.lines[1].start).toBeCloseTo((sync.lines[0].start + sync.lines[2].start) / 2, 1);
  });

  it("keeps starts strictly increasing and inside the format", () => {
    const song = makeSong([{ name: "Verse", lines: VERSE }]);
    const { sync } = alignSong(song, analysis([]));
    for (let i = 1; i < sync.lines.length; i++) expect(sync.lines[i].start).toBeGreaterThan(sync.lines[i - 1].start);
    expect(sync.lines.every((l) => l.start >= 0)).toBe(true);
  });

  it("measures the record's tempo from the lines and suggests it", () => {
    // record 10% slower: each bar takes 4.4 s instead of 4
    const song = makeSong([{ name: "Verse", lines: [...VERSE, ...CHORUS] }], 60);
    const starts = [...VERSE, ...CHORUS].map((_, i) => 3 + i * 4.4);
    const { report } = alignSong(song, analysis(sing([...VERSE, ...CHORUS], starts), { tempo: 109 }));
    expect(report.lineTempo).toBeCloseTo(54.5, 0);
    // the beat tracker said 109 (double time); it folds to the octave near the line tempo
    expect(report.tempo).toBeCloseTo(54.5, 0);
    expect(suggestedBpm(report)).toBe(55);
  });

  it("ignores bars the record leaves out when measuring its tempo", () => {
    // same tempo as the sheet (4 s per line), but the record skips the sheet's 5th bar entirely:
    // a straight-line fit would read that as faster playing; the median of neighbouring lines doesn't
    const lines = [...VERSE, ...CHORUS, "one more line to end the song", "and one more after that"];
    const song = makeSong([{ name: "Verse", lines }], 60);
    const starts = lines.map((_, i) => 3 + i * 4 - (i >= 4 ? 4 : 0) - (i >= 6 ? 4 : 0));
    const { report } = alignSong(song, analysis(sing(lines, starts), { tempo: 60, duration: 60 }));
    expect(report.lineTempo).toBeCloseTo(60, 0);
  });

  it("orders the seed song's lines like the player", () => {
    const lines = orderedLines(seedSong);
    for (let i = 1; i < lines.length; i++) expect(lines[i].from).toBeGreaterThanOrEqual(lines[i - 1].from);
  });
});

describe("chord anchors and beat snap", () => {
  /** Riff of one bar: G for 4 slots, then C for 12. Line chords as given. */
  function chordSong(lines: { lyric: string; chords: { name: string; pos: number }[] }[]): Song {
    const song = makeSong([{ name: "Verse", lines: lines.map((l) => l.lyric) }]);
    return {
      ...song,
      chords: { ...song.chords, G: { frets: [3, 0, 0, 0, 2, 3], fingers: [3, 0, 0, 0, 1, 2] } },
      riffs: [{ ...song.riffs[0], chords: [{ name: "G", slot: 0 }, { name: "C", slot: 4 }] }],
      sections: song.sections.map((sec) => ({ ...sec, lines: sec.lines.map((l, i) => ({ ...l, chords: lines[i].chords })) })),
    };
  }

  it("finds the word at a character position", () => {
    expect(wordIndexAt("A thousand candles", 0)).toBe(0);
    expect(wordIndexAt("A thousand candles", 2)).toBe(1);
    expect(wordIndexAt("A thousand candles", 5)).toBe(1);
    expect(wordIndexAt("A thousand candles", 12)).toBe(2);
    expect(wordIndexAt("A thousand candles", 99)).toBe(2);
  });

  it("anchors a pickup line to the word under its first chord, backed off by the chord's slots", () => {
    // "A" is a pickup; the chord C (slot 4 of the bar) sits on "thousand"
    const lyric = "A thousand candles in the window";
    const song = chordSong([{ lyric, chords: [{ name: "C", pos: 2 }] }]);
    const words = sing([lyric], [10]);
    words[0] = { w: "A", start: 9.2, end: 9.4 }; // sung early, as pickups are
    const { sync, report } = alignSong(song, analysis(words, { tempo: 60 }));
    // "thousand" at 10.4; C starts 4 slots (1 s at 60 bpm) into the line; less the 0.15 s lead
    expect(sync.lines[0].start).toBeCloseTo(10.4 - 1 - 0.15, 2);
    expect(report.lines[0].chordAnchored).toBe(true);
    expect(report.lines[0].snapMs).toBeNull();
  });

  it("writes `sung` (when the singer starts the line): earlier than start for a pickup, never after it", () => {
    const pickup = "A thousand candles in the window";
    const song = chordSong([
      { lyric: pickup, chords: [{ name: "C", pos: 2 }] },
      { lyric: VERSE[1], chords: [{ name: "G", pos: 0 }] },
    ]);
    const words = sing([pickup, VERSE[1]], [10, 14]);
    words[0] = { w: "A", start: 9.2, end: 9.4 };
    const { sync } = alignSong(song, analysis(words, { tempo: 60 }));
    const [l0, l1] = sync.lines;
    // the bar starts under "thousand" (9.4, less the 0.15 s lead); the singing starts on the pickup "A"
    // (9.2, less the same lead)
    expect(l0.start).toBeCloseTo(9.25, 2);
    expect(l0.sung).toBeCloseTo(9.05, 2);
    // chord on the first word: start is that word (14) less the lead; the singing starts there too
    expect(l1.start).toBeCloseTo(13.85, 5);
    expect(l1.sung).toBeCloseTo(13.85, 2);
    for (const l of [l0, l1]) expect(l.sung!).toBeLessThanOrEqual(l.start);
  });

  it("clamps `sung` to the start when the start snaps earlier than the singing", () => {
    const song = makeSong([{ name: "Verse", lines: VERSE.slice(0, 2) }]);
    // first word at 10 → 9.85 unsnapped; a beat at 9.75 pulls the start before the singing
    const { sync } = alignSong(song, analysis(sing(VERSE.slice(0, 2), [10, 14]), { beats: [9.75] }));
    const l0 = sync.lines[0];
    expect(l0.start).toBe(9.75);
    expect(l0.sung).toBe(9.75);
  });

  it("leaves `sung` out for instrumental lines and lines that weren't heard", () => {
    const song = makeSong([
      { name: "Intro", lines: [""] },
      { name: "Verse", lines: VERSE },
    ]);
    // line 2 ("counting every stone…") isn't sung at all
    const { sync, report } = alignSong(song, analysis(sing([null, VERSE[0], null, VERSE[2], VERSE[3]], [0, 8, 0, 16, 20])));
    const byKey = new Map(sync.lines.map((l) => [`${l.section}:${l.line}`, l]));
    expect(report.lines[2].status).toBe("missing");
    expect(byKey.get("0:0")).toBeDefined();
    expect(byKey.get("0:0")!.sung).toBeUndefined();
    expect(byKey.get("1:1")).toBeDefined();
    expect(byKey.get("1:1")!.sung).toBeUndefined();
    expect(byKey.get("1:0")!.sung).toBeCloseTo(7.85, 2);
    expect(byKey.get("1:2")!.sung).toBeCloseTo(15.85, 2);
  });

  it("uses the chord word's time as the start when the chord is at pos 0", () => {
    const song = chordSong([{ lyric: VERSE[0], chords: [{ name: "G", pos: 0 }] }]);
    const { sync, report } = alignSong(song, analysis(sing([VERSE[0]], [7])));
    // the chord word at 7, less the 0.15 s lead for Whisper's late word times
    expect(sync.lines[0].start).toBeCloseTo(6.85, 5);
    expect(report.lines[0].chordAnchored).toBe(true);
  });

  it("snaps to a beat within 0.15 s and reports by how much", () => {
    const song = makeSong([{ name: "Verse", lines: VERSE.slice(0, 2) }]);
    // starts 9.85 and 13.85; a beat at 9.95 is close to the first, none near the second
    const { sync, report } = alignSong(song, analysis(sing(VERSE.slice(0, 2), [10, 14]), { beats: [9.95, 15] }));
    expect(sync.lines[0].start).toBe(9.95);
    expect(report.lines[0].snapMs).toBe(100);
    expect(sync.lines[1].start).toBeCloseTo(13.85, 2);
    expect(report.lines[1].snapMs).toBeNull();
  });

  it("among close beats, keeps whole bars from the previous line", () => {
    const song = makeSong([{ name: "Verse", lines: VERSE.slice(0, 2) }]);
    // At 60 bpm a bar is 4 s. Line 1 snaps to 4.0. Line 2 (unsnapped 8.05) has beats at 7.95 and 8.15, both
    // 0.1 s away. 7.95 is 0.9875 bars after line 1 (0.0125 off a whole bar), 8.15 is 1.0375 bars (0.0375 off),
    // so 7.95 wins.
    const { sync, report } = alignSong(song, analysis(sing(VERSE.slice(0, 2), [4.15, 8.2]), { beats: [4.0, 7.95, 8.15] }));
    expect(sync.lines[0].start).toBe(4);
    expect(sync.lines[1].start).toBe(7.95);
    expect(report.lines[1].snapMs).toBe(-100);
  });

  it("with double-time beats, snaps only to every other beat (the half that fits the lines)", () => {
    const song = makeSong([{ name: "Verse", lines: VERSE }]);
    // 60 bpm song, tracker at 120: beats every 0.5 s, the real ones on whole seconds. Line 1 (unsnapped 4.4)
    // is near only the off-beat 4.5; the other lines sit on whole seconds, so the whole-second half wins and
    // line 1 is left unsnapped rather than pulled onto the off-beat.
    const beats = Array.from({ length: 50 }, (_, i) => i * 0.5);
    const { sync } = alignSong(song, analysis(sing(VERSE, [4.55, 8.15, 12.15, 16.15]), { tempo: 120, beats }));
    expect(sync.lines.map((l) => +l.start.toFixed(2))).toEqual([4.4, 8, 12, 16]);
    // without double time every beat counts and line 1 takes the nearer 4.5
    const plain = alignSong(song, analysis(sing(VERSE, [4.55, 8.15, 12.15, 16.15]), { tempo: 60, beats }));
    expect(plain.sync.lines[0].start).toBe(4.5);
  });

  it("snapBeats keeps every beat unless the tracker runs at about double the line tempo", () => {
    const beats = [0, 0.5, 1, 1.5, 2, 2.5];
    expect(snapBeats(beats, 60, 60, [1])).toEqual(beats);
    expect(snapBeats(beats, 120, 60, [1, 2])).toEqual([0, 1, 2]);
    expect(snapBeats(beats, 118, 60, [0.5, 1.5])).toEqual([0.5, 1.5, 2.5]);
  });
});

describe("foldTempo", () => {
  it("halves or doubles toward the reference", () => {
    expect(foldTempo(144, 72)).toBe(72);
    expect(foldTempo(37, 72)).toBe(74);
    expect(foldTempo(74, 72)).toBe(74);
  });
});
