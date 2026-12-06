import { describe, expect, it } from "vitest";
import {
  accentAt,
  barTicks,
  bendLabel,
  clickTicks,
  columnStep,
  countAt,
  isCompound,
  nearestBend,
  pulseBpm,
  pulseTicks,
  pulsesPerBar,
  quarterBpm,
  secondsAt,
  secondsPerTick,
} from "./meter";

const ts = (beats: number, unit: number) => ({ beats, unit });
const count = (tick: number, m = ts(4, 4)) => {
  const c = countAt(tick, m);
  return `${c.beat}${c.sub}`;
};

describe("bar length and pulse", () => {
  it("sizes a bar as beats × (4 / unit) × 24 ticks", () => {
    expect(barTicks(ts(4, 4))).toBe(96);
    expect(barTicks(ts(3, 4))).toBe(72);
    expect(barTicks(ts(6, 8))).toBe(72);
    expect(barTicks(ts(7, 8))).toBe(84);
    expect(barTicks(ts(12, 8))).toBe(144);
    expect(barTicks(ts(2, 2))).toBe(96);
    expect(barTicks(ts(5, 16))).toBe(30);
  });

  it("feels 6/8, 9/8 and 12/8 in dotted quarters; 3/8 and 7/8 in eighths", () => {
    expect([ts(6, 8), ts(9, 8), ts(12, 8), ts(6, 16)].map(isCompound)).toEqual([true, true, true, true]);
    expect([ts(3, 8), ts(7, 8), ts(4, 4), ts(3, 4)].map(isCompound)).toEqual([false, false, false, false]);
    expect(pulseTicks(ts(6, 8))).toBe(36);
    expect(pulseTicks(ts(7, 8))).toBe(12);
    expect(pulsesPerBar(ts(6, 8))).toBe(2);
    expect(pulsesPerBar(ts(12, 8))).toBe(4);
    expect(pulsesPerBar(ts(7, 8))).toBe(7);
    expect(pulsesPerBar(ts(3, 4))).toBe(3);
  });

  it("times ticks from a quarter-note bpm in every meter", () => {
    expect(secondsPerTick(60)).toBeCloseTo(1 / 24);
    expect(secondsAt(96, 120)).toBe(2); // one 4/4 bar at 120
    expect(secondsAt(72, 90)).toBe(2); // one 6/8 bar at quarter = 90 (dotted quarter = 60)
    // a v2 16th-note slot s at bpm b lasted s × 60 / (b × 4); tick 6s gives exactly the same number
    for (const bpm of [72, 76, 104, 155])
      for (const s of [1, 3, 17, 255, 1001]) expect(secondsAt(6 * s, bpm)).toBe((s * 60) / (bpm * 4));
  });

  it("converts between quarter-note bpm and the dotted-quarter pulse", () => {
    expect(pulseBpm(90, ts(6, 8))).toBe(60);
    expect(quarterBpm(60, ts(6, 8))).toBe(90);
    expect(pulseBpm(120, ts(4, 4))).toBe(120);
    expect(pulseBpm(120, ts(7, 8))).toBe(240); // eighth pulse
  });
});

describe("metronome clicks", () => {
  it("clicks quarters in 4/4 with the bar accented", () => {
    expect(clickTicks(0, 192, ts(4, 4))).toEqual(
      [0, 24, 48, 72, 96, 120, 144, 168].map((tick) => ({ tick, accent: tick % 96 === 0 })),
    );
  });

  it("clicks the dotted quarter in 6/8: two per bar", () => {
    expect(clickTicks(0, 144, ts(6, 8))).toEqual([
      { tick: 0, accent: true },
      { tick: 36, accent: false },
      { tick: 72, accent: true },
      { tick: 108, accent: false },
    ]);
  });

  it("clicks every eighth in 7/8 and three beats in 3/4, from a mid-bar start", () => {
    expect(clickTicks(0, 84, ts(7, 8)).map((c) => c.tick)).toEqual([0, 12, 24, 36, 48, 60, 72]);
    expect(clickTicks(30, 150, ts(3, 4))).toEqual([
      { tick: 48, accent: false },
      { tick: 72, accent: true },
      { tick: 96, accent: false },
      { tick: 120, accent: false },
      { tick: 144, accent: true },
    ]);
    expect(clickTicks(0, 288, ts(12, 8)).filter((c) => c.accent).map((c) => c.tick)).toEqual([0, 144]);
  });
});

describe("count readout", () => {
  it("counts 1 e & a in 4/4", () => {
    expect([0, 6, 12, 18, 24, 36, 72, 90].map((t) => count(t))).toEqual(["1", "1 e", "1 &", "1 a", "2", "2 &", "4", "4 a"]);
  });

  it("counts 1 trip let for triplets", () => {
    expect([0, 8, 16, 24, 32, 40].map((t) => count(t))).toEqual(["1", "1 trip", "1 let", "2", "2 trip", "2 let"]);
  });

  it("counts 1 2 3 4 5 6 in 6/8, and the eighths of 7/8 and 12/8", () => {
    expect([0, 12, 24, 36, 48, 60].map((t) => count(t, ts(6, 8)))).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(count(6, ts(6, 8))).toBe("1 &");
    expect([0, 72, 78].map((t) => count(t, ts(7, 8)))).toEqual(["1", "7", "7 &"]);
    expect(count(132, ts(12, 8))).toBe("12");
  });

  it("numbers bars in the riff's meter", () => {
    expect(countAt(84, ts(7, 8))).toEqual({ bar: 2, beat: 1, sub: "" });
    expect(countAt(72, ts(3, 4))).toMatchObject({ bar: 2, beat: 1 });
    expect(countAt(72, ts(4, 4))).toMatchObject({ bar: 1, beat: 4 });
    expect(countAt(143, ts(6, 8))).toMatchObject({ bar: 2, beat: 6 });
  });
});

describe("tab columns, accents and bends", () => {
  it("keeps 16th columns for straight beats and uses 3 for a triplet beat", () => {
    expect(columnStep([], 24)).toBe(6);
    expect(columnStep([0, 12], 24)).toBe(6);
    expect(columnStep([0, 8, 16], 24)).toBe(8);
    expect(columnStep([4, 20], 24)).toBe(4);
    expect(columnStep([3], 24)).toBe(3);
    expect(columnStep([6, 8], 24)).toBe(2);
    expect(columnStep([5], 24)).toBe(1);
  });

  it("accents the bar, then pulses, then the 8th grid and triplets, then finer notes", () => {
    expect([0, 24, 12, 8, 6].map((t) => accentAt(t))).toEqual([1.12, 1, 0.88, 0.88, 0.8]);
    expect([0, 36, 12, 6].map((t) => accentAt(t, ts(6, 8)))).toEqual([1.12, 1, 0.88, 0.8]);
  });

  it("labels and snaps bends", () => {
    expect([0.5, 1, 1.5, 2].map(bendLabel)).toEqual(["¼", "½", "¾", "full"]);
    expect([0.2, 0.8, 1.3, 1.6, 3].map(nearestBend)).toEqual([0.5, 1, 1.5, 1.5, 2]);
  });
});
