import { describe, expect, it } from "vitest";
import { validateSong } from "@/lib/song/schema";
import { beatsTo, makeStructSong as makeBare, syncFromBars, type FixtureLine } from "./__fixtures__/song";
import { actionText, applyPassOps, barsToRepeat, editRiff, mapSlot, measureSegments, planStructure, structureSummaryText, timingTotals } from "./fit";

const strictOk = (song: Parameters<typeof validateSong>[0]) => {
  const r = validateSong(song, { strict: true });
  expect(r.ok ? [] : r.errors).toEqual([]);
};

/**
 * The song plus four 2-bar "tail" lines that match the record, so the record's overall tempo (a median over
 * the lines) stays put while the lines under test vary.
 */
function makeStructSong(riffs: Record<string, string[]>, passes: string[], lines: FixtureLine[]) {
  const n = passes.length;
  const tail = [0, 1, 2, 3].map((k) => ({ section: "Outro", pass: n + k, lyric: `tail line ${k + 1}` }));
  return makeBare({ ...riffs, t: ["A", "B"] }, [...passes, "t", "t", "t", "t"], [...lines, ...tail]);
}

/** Four 2-bar verse lines on one riff, one per pass. */
const verse = () =>
  makeStructSong({ v: ["A", "B"] }, ["v", "v", "v", "v"], [0, 1, 2, 3].map((pass) => ({ pass, lyric: `la la line ${pass + 1}`, pos: [0, 6] })));

describe("measureSegments", () => {
  it("counts the record's bars at its overall tempo", () => {
    const song = verse();
    // the record is 25% slower throughout; line 3 lasts 3 of its bars
    const sync = syncFromBars(song, [2, 2, 3, 2], { factor: 1.25 });
    const { overall, segments } = measureSegments({ song, sync });
    expect(overall).toBeCloseTo(1.25);
    expect(segments.map((s) => +s.recordBarsExact.toFixed(2))).toEqual([2, 2, 3, 2, 2, 2, 2, 2]);
    expect(segments.map((s) => s.delta)).toEqual([0, 0, 1, 0, 0, 0, 0, 0]);
    expect(segments[0].kind).toBe("body");
    expect(segments[7].kind).toBe("end");
  });

  it("rounds to the nearest bar and measures how far from whole it is", () => {
    const song = verse();
    const sync = syncFromBars(song, [2, 2.2, 2.8, 2]);
    const { segments } = measureSegments({ song, sync });
    expect(segments[1].delta).toBe(0);
    expect(segments[1].fraction).toBeCloseTo(0.2);
    expect(segments[2].delta).toBe(1);
    expect(segments[2].fraction).toBeCloseTo(0.2);
  });

  it("prefers a whole count on the beat grid when the clock is between bars", () => {
    const song = verse();
    const sync = syncFromBars(song, [2, 2, 2, 2]);
    // nudge line 3 so the clock says 1.68 bars, but the beats between the lines still number 8
    sync.lines[2].start -= 1.3;
    const beats = beatsTo(40).filter((b) => b < sync.lines[2].start || b >= sync.lines[2].start + 1.3);
    const { segments } = measureSegments({ song, sync, beats });
    expect(segments[1].recordBarsExact).toBeCloseTo(1.675, 2);
    expect(segments[1].beatBars).toBe(1.75);
    // 0.32 from whole by the clock (ambiguous), 0.25 by the beats (not)
    expect(segments[1].fraction).toBeCloseTo(0.25);
  });
});

describe("editing riffs", () => {
  it("removes and repeats bars, mapping slots and chord origins", () => {
    const riff = makeStructSong({ r: ["A", "B", "B"] }, ["r"], [{ pass: 0, lyric: "" }]).riffs[0];
    const cut = editRiff(riff, [{ kind: "remove", from: 32, to: 48 }]);
    expect(cut.riff.length).toBe(32);
    expect(cut.riff.chords).toEqual([
      { name: "A", slot: 0 },
      { name: "B", slot: 16 },
    ]);
    const add = editRiff(riff, [{ kind: "insert", at: 16, from: 0, to: 16 }]);
    expect(add.riff.length).toBe(64);
    // the copied A bar joins the A chord; its notes are bar 1's notes
    expect(add.riff.chords).toEqual([
      { name: "A", slot: 0 },
      { name: "B", slot: 32 },
    ]);
    expect(add.riff.notes.filter((n) => n.slot >= 16 && n.slot < 32).map((n) => n.fret)).toEqual([1, 1, 1, 1]);
    expect(mapSlot([{ kind: "insert", at: 16, from: 0, to: 16 }], 16)).toBe(32);
    expect(mapSlot([{ kind: "remove", from: 0, to: 32 }], 48)).toBe(16);
  });

  it("drops a tie whose note before it was removed", () => {
    const riff = makeStructSong({ r: ["A", "B"] }, ["r"], [{ pass: 0, lyric: "" }]).riffs[0];
    riff.notes = riff.notes.map((n) => (n.slot === 16 && n.string === 0 ? { ...n, tie: true } : n)).filter((n) => !(n.slot < 16 && n.string === 0));
    const out = editRiff(riff, [{ kind: "remove", from: 0, to: 16 }]);
    expect(out.riff.notes[0]).toEqual({ slot: 0, string: 0, fret: 2 });
  });

  it("words the actions", () => {
    expect(actionText("remove", 1, ["G"])).toBe("removed 1 bar of G");
    expect(actionText("add", 2, ["Am"])).toBe("added 2 bars of Am");
    expect(actionText("remove", 4, ["Am", "G"])).toBe("removed 4 bars: Am G");
  });
});

describe("barsToRepeat", () => {
  const line = (lyric: string, pos: number[], bars = ["A", "B", "B"]) => {
    const song = makeStructSong({ r: bars }, ["r"], [{ pass: 0, lyric, pos }]);
    return { riff: song.riffs[0], line: song.sections[0].lines[0] };
  };

  it("gives the bar to the chord whose words are most crowded", () => {
    // A: 4 words in 1 bar, B: 5 words in 2 bars → A's bar is repeated (A B B → A A B B)
    const { riff, line: l } = line("one two three four five six seven eight nine", [0, 19]);
    expect(barsToRepeat(riff, l, 1)).toEqual([{ from: 0, to: 16, chord: "A" }]);
    // A: 1 word, B: 8 words → B's last bar
    const b = line("one two three four five six seven eight nine", [0, 4]);
    expect(barsToRepeat(b.riff, b.line, 1)).toEqual([{ from: 32, to: 48, chord: "B" }]);
  });

  it("falls back to the line's first chord without words to go by", () => {
    const { riff, line: l } = line("", [0, 0]);
    expect(barsToRepeat(riff, l, 2)).toEqual([
      { from: 0, to: 16, chord: "A" },
      { from: 0, to: 16, chord: "A" },
    ]);
  });

  it("shares extra bars out one at a time", () => {
    const { riff, line: l } = line("one two three four five six", [0, 10], ["A", "B"]);
    // A: 3 words/1 bar, B: 3 words/1 bar → A first (tie), then B (3/1 beats A's 3/2)
    expect(barsToRepeat(riff, l, 2)?.map((p) => p.chord)).toEqual(["A", "B"]);
  });
});

describe("planStructure", () => {
  it("removes bars from the end of a line the record plays shorter", () => {
    const song = makeStructSong({ v: ["A", "B"], w: ["A", "B", "B"] }, ["v", "w", "v"], [
      { pass: 0, lyric: "first line here" },
      { pass: 1, lyric: "long line with words", pos: [0, 10] },
      { pass: 2, lyric: "last line here" },
    ]);
    const sync = syncFromBars(song, [2, 2, 2]);
    const { song: out, report } = planStructure({ song, sync });
    const w = out.riffs.find((r) => r.id === "w")!;
    expect(w.length).toBe(32);
    expect(w.chords.map((c) => c.name)).toEqual(["A", "B"]);
    expect(out.sections[0].lines[1]).toMatchObject({ fromSlot: 0, toSlot: 32, chords: [{ name: "A", pos: 0 }, { name: "B", pos: 10 }] });
    expect(report.lines[1]).toMatchObject({ preview: "long line with words", sheetBars: 3, recordBars: 2, action: "remove", actionText: "removed 1 bar of B", flagged: false });
    expect(report.summary).toMatchObject({ lines: 7, matchedBefore: 6, matchedAfter: 7, added: 0, removed: 1 });
    strictOk(out);
  });

  it("trims an instrumental intro from its start, so it still leads into the first line", () => {
    const song = makeStructSong({ i: ["A", "B", "C", "D"], v: ["A", "B"] }, ["i", "v", "v"], [
      { section: "Intro", pass: 0, lyric: "" },
      { pass: 1, lyric: "first line here" },
      { pass: 2, lyric: "second line here" },
    ]);
    const sync = syncFromBars(song, [2, 2, 2]);
    const { song: out, report } = planStructure({ song, sync });
    const intro = out.riffs.find((r) => r.id === "i")!;
    expect(intro.length).toBe(32);
    expect(intro.chords).toEqual([
      { name: "C", slot: 0 },
      { name: "D", slot: 16 },
    ]);
    // the notes kept are bars 3 and 4's
    expect([...new Set(intro.notes.map((n) => n.fret))]).toEqual([3, 4]);
    expect(out.sections[0].lines[0]).toMatchObject({ fromSlot: 0, toSlot: 32, chords: [{ name: "C" }, { name: "D" }] });
    expect(report.lines[0]).toMatchObject({ preview: "Instrumental", action: "remove", actionText: "removed 2 bars: A B" });
    strictOk(out);
  });

  it("repeats the bar of the chord the words crowd, and shifts later lines in the same pass", () => {
    const song = makeStructSong({ c: ["A", "B", "B", "C", "C"] }, ["c", "c"], [
      { section: "Chorus", pass: 0, lyric: "one two three four five six seven eight nine", from: 0, to: 48, pos: [0, 19] },
      { section: "Chorus", pass: 0, lyric: "then the rest", from: 48, to: 80 },
      { section: "Chorus", pass: 1, lyric: "one two three four five six seven eight nine", from: 0, to: 48, pos: [0, 19] },
      { section: "Chorus", pass: 1, lyric: "then the rest", from: 48, to: 80 },
    ]);
    const sync = syncFromBars(song, [4, 2, 3, 2]);
    const { song: out, report } = planStructure({ song, sync });
    expect(report.lines[0]).toMatchObject({ sheetBars: 3, recordBars: 4, action: "add", actionText: "added 1 bar of A", riffs: ["c@0"] });

    // pass 0 gets its own variant; pass 1 keeps the original riff, untouched
    const variant = out.riffs.find((r) => r.id === "c@0")!;
    expect(variant.length).toBe(96);
    expect(variant.chords.map((c) => [c.name, c.slot])).toEqual([
      ["A", 0],
      ["B", 32],
      ["C", 64],
    ]);
    expect(out.riffs.find((r) => r.id === "c")).toEqual(song.riffs[0]);
    expect(out.riffs.map((r) => r.id)).toEqual(["c", "c@0", "t"]);
    expect(out.arrangement.map((a) => a.riffId)).toEqual(["c@0", "c", "t", "t", "t", "t"]);
    const [l0, l1, l2, l3] = out.sections[0].lines;
    expect(l0).toMatchObject({ riffId: "c@0", fromSlot: 0, toSlot: 64, chords: [{ name: "A", pos: 0 }, { name: "B", pos: 19 }] });
    expect(l1).toMatchObject({ riffId: "c@0", fromSlot: 64, toSlot: 96 });
    expect(l2).toEqual(song.sections[0].lines[2]);
    expect(l3).toEqual(song.sections[0].lines[3]);
    // every lyric is kept
    expect(out.sections.flatMap((s) => s.lines.map((l) => l.lyric))).toEqual(song.sections.flatMap((s) => s.lines.map((l) => l.lyric)));
    strictOk(out);
  });

  it("leaves ambiguous lengths and poorly matched lines alone, and flags them", () => {
    const song = verse();
    const sync = syncFromBars(song, [2, 2.5, 3, 2]);
    const { song: out, report } = planStructure({ song, sync, lineConfidence: [{ section: 0, line: 2, confidence: 0.4 }] });
    expect(out).toEqual(song);
    expect(report.lines[1]).toMatchObject({ action: "flagged", flagged: true });
    expect(report.lines[1].reason).toMatch(/too close to halfway/);
    expect(report.lines[2]).toMatchObject({ action: "flagged", flagged: true });
    expect(report.lines[2].reason).toMatch(/40% of this line's words/);
    expect(report.summary.flagged).toBe(2);
  });

  it("blames the sync when two ambiguous neighbours add up to the sheet", () => {
    const song = verse();
    const sync = syncFromBars(song, [2, 2.5, 1.5, 2]);
    const { report } = planStructure({ song, sync });
    expect(report.lines[1].reason).toMatch(/next line's start in the sync looks off/);
    expect(report.lines[2].reason).toMatch(/this line's start in the sync looks off/);
  });

  it("follows the record even below the import's one-bar-per-8-words rule", () => {
    // that rule only stops Claude squeezing lines while importing; here the record measures the line
    const words = "one two three four five six seven eight nine ten";
    const song = makeStructSong({ v: ["A", "B"] }, ["v", "v", "v"], [0, 1, 2].map((pass) => ({ pass, lyric: words, pos: [0, 20] })));
    const sync = syncFromBars(song, [2, 1, 2]);
    const { report } = planStructure({ song, sync });
    expect(report.lines[1].action).toBe("remove");
  });

  it("makes synced playback need far fewer cuts and holds", () => {
    const song = makeStructSong({ v: ["A", "B"], w: ["A", "B", "B"] }, ["v", "w", "v", "v"], [
      { pass: 0, lyric: "first line here" },
      { pass: 1, lyric: "long line with words", pos: [0, 10] },
      { pass: 2, lyric: "third line here" },
      { pass: 3, lyric: "last line here" },
    ]);
    const sync = syncFromBars(song, [3, 2, 2, 2]);
    const plan = planStructure({ song, sync });
    expect(plan.report.lines.map((l) => l.action).slice(0, 4)).toEqual(["add", "remove", "match", "match"]);
    const before = timingTotals(song, sync);
    const after = timingTotals(plan.song, sync);
    expect(before.cutSec + before.holdSec).toBeGreaterThan(5);
    expect(after.cutSec + after.holdSec).toBeLessThan(0.01);
  });

  it("summarises", () => {
    expect(structureSummaryText({ lines: 25, matchedBefore: 19, matchedAfter: 23, added: 2, removed: 6, flagged: 2 })).toBe(
      "Matched 23 of 25 lines to the record: added 2 bars, removed 6 bars. 2 lines were left as written: check them by ear.",
    );
    expect(structureSummaryText({ lines: 4, matchedBefore: 4, matchedAfter: 4, added: 0, removed: 0, flagged: 0 })).toBe("Matched 4 of 4 lines to the record. The bars already match.");
  });
});

describe("applyPassOps", () => {
  it("edits a riff in place when only one pass plays it", () => {
    const song = makeStructSong({ v: ["A", "B"], w: ["C", "D"] }, ["v", "w"], [
      { pass: 0, lyric: "first line here" },
      { pass: 1, lyric: "second line here" },
    ]);
    const { song: out, riffIds } = applyPassOps(song, new Map([[1, [{ kind: "remove" as const, from: 16, to: 32 }]]]));
    expect(riffIds.get(1)).toBe("w");
    expect(out.riffs.map((r) => [r.id, r.length])).toEqual([
      ["v", 32],
      ["w", 16],
      ["t", 32],
    ]);
    expect(out.sections[0].lines[1]).toMatchObject({ toSlot: 16, chords: [{ name: "C", pos: 0 }] });
    strictOk(out);
  });
});

describe("ad-lib lines", () => {
  it("are recognised so they don't anchor the sync", async () => {
    const { isAdLib } = await import("@/lib/music/sync");
    expect(isAdLib("hooh yeah yeah.")).toBe(true);
    expect(isAdLib("woah oh Woah wo-oh")).toBe(true);
    expect(isAdLib("walk the river road")).toBe(false);
    expect(isAdLib("")).toBe(false);
  });
});
