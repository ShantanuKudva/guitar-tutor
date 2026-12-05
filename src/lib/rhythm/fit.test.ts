import { describe, expect, it } from "vitest";
import { LEAD, makeOnsets, makeSong, makeSync, PASS_SEC, SLOT } from "./__fixtures__/song";
import { alignBar, barWindow, eventPitches, fitRhythm, passSlots, pickSlot, pitchClass, posInBar, recordClock, settleBar } from "./fit";

// The tab has the first note of each bar a step late and a stagger in bar 2; the record plays it straight.
const TAB: [number[], number[]] = [
  [1, 4, 8, 12],
  [1, 4, 7, 9, 12],
];
const REAL = [0, 4, 8, 12, 16, 20, 24, 26, 28];
const FIXED = [
  [0, 4, 8, 12],
  [0, 4, 8, 10, 12],
];

function run(onsets = makeOnsets(REAL), passes = 3, tab = TAB) {
  const song = makeSong(tab, passes);
  const clock = recordClock(song, makeSync(passes));
  if (!clock) throw new Error("no clock");
  return fitRhythm(song, clock, onsets).riffs[0];
}

/** Deterministic ±20 ms jitter. */
const jitter = (pass: number, step: number) => (((pass * 31 + step * 17) % 9) - 4) * 0.005;

describe("recordClock", () => {
  it("maps pass starts to the synced line starts and spreads slots evenly between them", () => {
    const song = makeSong(TAB);
    const clock = recordClock(song, makeSync())!;
    expect(clock(0)).toBeCloseTo(LEAD);
    expect(clock(32)).toBeCloseTo(LEAD + PASS_SEC);
    expect(clock(40)).toBeCloseTo(LEAD + PASS_SEC + 8 * SLOT);
  });

  it("is null without a sync", () => {
    expect(recordClock(makeSong(TAB), null)).toBeNull();
  });
});

describe("barWindow", () => {
  it("snaps the downbeat to a nearby beat and keeps the bar's length from the beat grid", () => {
    const clock = (abs: number) => 2.1 + abs * 0.3; // the sync stretches this bar (4.8 s instead of 4 s)
    const beats = Array.from({ length: 20 }, (_, i) => i);
    const w = barWindow(clock, beats, 0, 16);
    expect(w.start).toBe(2);
    expect(w.end).toBe(6);
    expect(posInBar(w, 3.5)).toBeCloseTo(6);
  });

  it("folds a beat tracker that counts eighths to quarter notes", () => {
    const clock = (abs: number) => 2 + abs * 0.25;
    const eighths = Array.from({ length: 40 }, (_, i) => i / 2);
    const w = barWindow(clock, eighths, 0, 16);
    expect(w.end - w.start).toBeCloseTo(4);
  });

  it("uses the sync clock alone without beats", () => {
    const w = barWindow((abs) => 1 + abs * 0.2, [], 0, 16);
    expect([w.start, w.end]).toEqual([1, 1 + 16 * 0.2]);
  });
});

describe("alignBar", () => {
  it("matches in order and lets the counts differ", () => {
    const got = alignBar([0, 4, 8], [{ pos: 0.1, strength: 1 }, { pos: 2, strength: 0.1 }, { pos: 4.2, strength: 1 }]);
    expect(got).toEqual([0.1, 4.2, null]);
  });

  it("prefers the onset whose new pitch is the note's when two are equally near", () => {
    const chroma = (pc: number) => Array.from({ length: 12 }, (_, i) => (i === pc ? 1 : 0));
    const got = alignBar([2], [{ pos: 1.5, strength: 1, chroma: chroma(4) }, { pos: 2.5, strength: 1, chroma: chroma(9) }], { eventGap: 2, onsetGap: 0.8, maxShift: 3, pitchWeight: 1.5 }, [[9]]);
    expect(got).toEqual([2.5]);
  });
});

describe("helpers", () => {
  it("pitch classes follow tuning, capo and fret (rows high e first)", () => {
    const song = makeSong(TAB);
    expect(pitchClass("B♭")).toBe(10);
    expect(eventPitches(song, [{ s: 5, f: 0 }])).toEqual([4]); // low E
    expect(eventPitches({ ...song, meta: { ...song.meta, capo: 1 } }, [{ s: 4, f: 3 }])).toEqual([1]); // C + capo 1 = C#
  });

  it("passSlots rounds, puts a near-downbeat first note on 0 and keeps one note per slot", () => {
    expect(passSlots([0.7, 4.4, 3.8, null], 16)).toEqual([0, 4, null, null]);
  });

  it("pickSlot takes the median, or with two passes the one nearer the tab", () => {
    expect(pickSlot([4, 4, 6], 6)).toBe(4);
    expect(pickSlot([4, 6], 6)).toBe(6);
  });

  it("settleBar places unmatched notes between their neighbours and keeps them in order", () => {
    expect(settleBar([1, 4, 7, 9, 12], [0, 4, null, 10, 12], 16)).toEqual([0, 4, 8, 10, 12]);
    expect(settleBar([0, 1, 2], [3, 3, null], 16)).toEqual([3, 4, 5]);
  });
});

describe("fitRhythm", () => {
  it("moves notes onto exact onsets", () => {
    const fit = run();
    expect(fit.bars.map((b) => b.after)).toEqual(FIXED);
    expect(fit.bars.map((b) => b.changed)).toEqual([true, true]);
    expect(fit.bars.every((b) => b.confidence === 1 && b.passes === 3)).toBe(true);
    expect(fit.slots).toEqual([0, 4, 8, 12, 16, 20, 24, 26, 28]);
  });

  it("copes with ±20 ms of jitter", () => {
    const fit = run(makeOnsets(REAL, 3, (p, s, t) => t + jitter(p, s)));
    expect(fit.bars.map((b) => b.after)).toEqual(FIXED);
  });

  it("fills in a note the record never played clearly", () => {
    // the onset on step 8 of bar 2 is missing in every pass
    const fit = run(makeOnsets(REAL, 3, (_p, s, t) => (s === 24 ? null : t)));
    expect(fit.bars[1].after).toEqual([0, 4, 8, 10, 12]);
    expect(fit.bars[1].confidence).toBeCloseTo(0.8);
  });

  it("ignores extra weak onsets", () => {
    const extra = [0, 1, 2].flatMap((pass) => [2, 6, 14, 18, 30].map((st) => ({ t: LEAD + pass * PASS_SEC + st * SLOT, strength: 0.1 })));
    const fit = run(makeOnsets(REAL, 3, undefined, extra));
    expect(fit.bars.map((b) => b.after)).toEqual(FIXED);
  });

  it("outvotes a sloppy pass with the median", () => {
    // pass 1 plays bar 2 a step late throughout
    const fit = run(makeOnsets(REAL, 3, (p, s, t) => (p === 1 && s >= 16 ? t + SLOT : t)));
    expect(fit.bars[1].after).toEqual([0, 4, 8, 10, 12]);
  });

  it("leaves a bar alone and flags it when too few of its notes were heard", () => {
    const fit = run(makeOnsets(REAL.filter((s) => s < 16)));
    expect(fit.bars[0].changed).toBe(true);
    expect(fit.bars[1]).toMatchObject({ changed: false, flagged: true, after: TAB[1], before: TAB[1] });
    expect(fit.bars[1].confidence).toBeLessThan(0.6);
    expect(fit.slots.slice(4)).toEqual(TAB[1].map((s) => 16 + s));
  });

  it("changes nothing when the tab already matches the record", () => {
    const fit = run(makeOnsets(REAL), 3, FIXED as [number[], number[]]);
    expect(fit.bars.map((b) => b.changed)).toEqual([false, false]);
    expect(fit.bars.map((b) => b.flagged)).toEqual([false, false]);
  });
});
