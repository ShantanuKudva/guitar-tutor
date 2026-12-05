import { describe, expect, it } from "vitest";
import { renderTab } from "./render";
import { riffById } from "./fixtures";

describe("renderTab", () => {
  it("draws one character per slot when every fret is one digit, like the v1 strict grid", () => {
    const t = renderTab(riffById("turn"));
    expect(t.rows).toEqual([
      "--------------3---|",
      "------1-----0--0--|", // the v1 parser put the last B-string 0 on slot 13
      "----2---2---------|",
      "------------------|",
      "------------------|",
      "--1-------3-------|",
    ]);
    expect(t.chordLine).toBe("  F       G        ");
    expect(t.width).toBe(19);
    expect(t.start.slice(0, 3)).toEqual([2, 3, 4]);
  });

  it("widens a slot's column for a two-digit fret, padding the other strings", () => {
    const t = renderTab({
      length: 4,
      chords: [{ name: "Am", slot: 0 }],
      notes: [
        { slot: 0, string: 0, fret: 12 },
        { slot: 0, string: 1, fret: 1 },
        { slot: 1, string: 0, fret: 3 }, // the neighbouring 16th on the same string stays its own note
      ],
    });
    expect(t.rows[0]).toBe("--123--|");
    expect(t.rows[1]).toBe("--1----|");
    expect(t.widths).toEqual([2, 1, 1, 1]);
    expect(t.start).toEqual([2, 4, 5, 6]);
    expect(t.chordLine).toBe("  Am    ");
  });

  it("puts a slide's '/' in the empty column before the note, or inside the cell when that is taken", () => {
    const free = renderTab({ length: 4, notes: [{ slot: 2, string: 1, fret: 3, slide: { from: 1 } }] });
    expect(free.rows[1]).toBe("---/3-|");
    const taken = renderTab({
      length: 4,
      notes: [
        { slot: 1, string: 1, fret: 1 },
        { slot: 2, string: 1, fret: 3, slide: { from: 1 } },
      ],
    });
    expect(taken.rows[1]).toBe("---1/3-|");
    expect(taken.widths[2]).toBe(2);
  });

  it("shows muted notes as x and ties in brackets", () => {
    const t = renderTab({
      length: 4,
      notes: [
        { slot: 0, string: 5, fret: 0, mute: true },
        { slot: 2, string: 5, fret: 3 },
        { slot: 3, string: 5, fret: 3, tie: true },
      ],
    });
    expect(t.rows[5]).toBe("--x-3(3)|");
  });

  it("maps character columns back to slots", () => {
    const t = renderTab({ length: 4, notes: [{ slot: 1, string: 0, fret: 10 }] });
    expect([0, 1, 2, 3, 4, 5, 6].map(t.slotAtCol)).toEqual([0, 0, 0, 1, 1, 2, 3]);
  });
});
