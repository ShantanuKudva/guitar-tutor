import { describe, expect, it } from "vitest";
import { cellText, renderTab } from "./render";
import { riffById } from "./fixtures";

// ticks: 24 per quarter note, so a 16th is 6 and an 8th triplet 8
describe("renderTab", () => {
  it("draws one character per 16th when every fret is one digit, like the v1 strict grid", () => {
    const t = renderTab(riffById("turn"));
    expect(t.rows).toEqual([
      "--------------3---|",
      "------1-----0--0--|", // the v1 parser put the last B-string 0 on 16th 13
      "----2---2---------|",
      "------------------|",
      "------------------|",
      "--1-------3-------|",
    ]);
    expect(t.chordLine).toBe("  F       G        ");
    expect(t.width).toBe(19);
    expect(t.start.slice(0, 3)).toEqual([2, 3, 4]);
    expect(t.ticks.slice(0, 3)).toEqual([0, 6, 12]);
  });

  it("widens a column for a two-digit fret, padding the other strings", () => {
    const t = renderTab({
      length: 24,
      chords: [{ name: "Am", slot: 0 }],
      notes: [
        { slot: 0, string: 0, fret: 12 },
        { slot: 0, string: 1, fret: 1 },
        { slot: 6, string: 0, fret: 3 }, // the neighbouring 16th on the same string stays its own note
      ],
    });
    expect(t.rows[0]).toBe("--123--|");
    expect(t.rows[1]).toBe("--1----|");
    expect(t.widths).toEqual([2, 1, 1, 1]);
    expect(t.start).toEqual([2, 4, 5, 6]);
    expect(t.chordLine).toBe("  Am    ");
  });

  it("puts a slide's '/' in the empty column before the note, or inside the cell when that is taken", () => {
    const free = renderTab({ length: 24, notes: [{ slot: 12, string: 1, fret: 3, slide: { from: 1 } }] });
    expect(free.rows[1]).toBe("---/3-|");
    const taken = renderTab({
      length: 24,
      notes: [
        { slot: 6, string: 1, fret: 1 },
        { slot: 12, string: 1, fret: 3, slide: { from: 1 } },
      ],
    });
    expect(taken.rows[1]).toBe("---1/3-|");
    expect(taken.widths[2]).toBe(2);
  });

  it("shows muted notes as x and ties in brackets", () => {
    const t = renderTab({
      length: 24,
      notes: [
        { slot: 0, string: 5, fret: 0, mute: true },
        { slot: 12, string: 5, fret: 3 },
        { slot: 18, string: 5, fret: 3, tie: true },
      ],
    });
    expect(t.rows[5]).toBe("--x-3(3)|");
  });

  it("maps character columns back to ticks, and ticks to columns", () => {
    const t = renderTab({ length: 24, notes: [{ slot: 6, string: 0, fret: 10 }] });
    expect([0, 1, 2, 3, 4, 5, 6].map(t.slotAtCol)).toEqual([0, 0, 0, 6, 6, 12, 18]);
    expect(t.columnOf(6)).toBe(1);
    expect(t.columnOf(7)).toBe(1);
  });

  it("draws a triplet beat with three columns and a straight beat with four", () => {
    const t = renderTab({
      length: 48,
      notes: [
        { slot: 0, string: 0, fret: 1 },
        { slot: 8, string: 0, fret: 2 },
        { slot: 16, string: 0, fret: 3 },
        { slot: 24, string: 0, fret: 5 },
        { slot: 36, string: 0, fret: 7 },
      ],
    });
    expect(t.ticks).toEqual([0, 8, 16, 24, 30, 36, 42]);
    expect(t.rows[0]).toBe("--1235-7-|");
  });

  it("draws 16th triplets and 32nds at their own density, and mixed 16ths and triplets on a finer grid", () => {
    const sixes = renderTab({ length: 24, notes: [0, 4, 8, 12, 16, 20].map((slot) => ({ slot, string: 1, fret: 1 })) });
    expect(sixes.ticks).toEqual([0, 4, 8, 12, 16, 20]);
    const thirty2 = renderTab({ length: 24, notes: [0, 3, 6, 9].map((slot) => ({ slot, string: 1, fret: 2 })) });
    expect(thirty2.ticks).toEqual([0, 3, 6, 9, 12, 15, 18, 21]);
    expect(thirty2.rows[1]).toBe("--2222----|");
    const mixed = renderTab({ length: 24, notes: [0, 6, 8].map((slot) => ({ slot, string: 1, fret: 0 })) });
    expect(mixed.ticks).toHaveLength(12); // every 2 ticks
  });

  it("separates bars with '|' in the riff's meter: 6/8 bars of 72 ticks", () => {
    const t = renderTab({
      length: 144,
      timeSignature: { beats: 6, unit: 8 },
      chords: [
        { name: "Em", slot: 0 },
        { name: "C", slot: 72 },
      ],
      notes: [0, 12, 24, 36, 48, 60, 72, 84, 96, 108, 120, 132].map((slot, k) => ({ slot, string: k % 3, fret: k % 3 })),
    });
    // each eighth is a beat of two 16th columns: 12 columns per bar, a bar line between the bars
    expect(t.rows[0]).toBe("--0-----0-----|0-----0-----|");
    expect(t.chordLine).toBe("  Em           C            ");
    expect(t.slotAtCol(14)).toBe(72); // the bar line belongs to the next bar
  });

  it("draws 7/8 bars of seven eighths", () => {
    const t = renderTab({ length: 168, timeSignature: { beats: 7, unit: 8 }, notes: [{ slot: 84, string: 5, fret: 0 }] });
    expect(t.rows[5].split("|")[0]).toHaveLength(2 + 14);
    expect(t.rows[5].indexOf("0")).toBe(2 + 14 + 1);
  });

  it("writes bends as 7b, 7b(9) and 7br", () => {
    expect(cellText({ fret: 7, bend: { amount: 0.5 } })).toBe("7b");
    expect(cellText({ fret: 7, bend: { amount: 2 } })).toBe("7b(9)");
    expect(cellText({ fret: 7, bend: { amount: 1, release: true } })).toBe("7b(8)r");
    expect(cellText({ fret: 7, bend: { amount: 1.5, release: true } })).toBe("7br");
    const t = renderTab({
      length: 24,
      notes: [
        { slot: 0, string: 2, fret: 7, bend: { amount: 2 } },
        { slot: 12, string: 2, fret: 7, bend: { amount: 0.5, release: true } },
      ],
    });
    expect(t.rows[2]).toBe("--7b(9)-7br-|");
    expect(t.rows[0]).toBe("------------|");
  });
});
