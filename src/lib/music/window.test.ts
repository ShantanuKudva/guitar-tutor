import { migrateRiff } from "@/lib/song/migrate";
import { describe, expect, it } from "vitest";
import { parseRiff } from "./tab";
import { fitWindow, toPhysical } from "./window";
import { demoRiff, riffById } from "./fixtures";
import type { Riff } from "@/lib/song/schema";

// written as v1 tab rows for readability, migrated to v2 notes
const riff = (rows: string[]): Riff => migrateRiff({ id: "x", name: "x", slots: [16], chords: [{ name: "Am", col: 0 }], rows });

describe("fitWindow", () => {
  it("shows the nut and frets 1–5 for a low riff", () => {
    const p = parseRiff(riffById("study"));
    expect(fitWindow(p, p.events[0].notes, 1)).toEqual({ start: 1, frets: 5 });
  });

  it("widens to the riff's highest fret when it is 6", () => {
    const p = parseRiff(riff(["-6--", "----", "----", "-1--", "----", "----"]));
    expect(fitWindow(p, null, 1)).toEqual({ start: 1, frets: 6 });
  });

  it("shows just the span for a riff that fits in 7 frets higher up", () => {
    const p = parseRiff(riff(["--5--8--", "--------", "-7------", "--------", "--------", "--------"]));
    // minF 5, maxF 8: span 4 → start 4, frets 5
    expect(fitWindow(p, null, 1)).toEqual({ start: 4, frets: 5 });
    const q = parseRiff(riff(["--3-----", "--------", "-9------", "--------", "--------", "--------"]));
    // minF 3, maxF 9: span 7 → start 2, frets 7
    expect(fitWindow(q, null, 1)).toEqual({ start: 2, frets: 7 });
  });

  it("uses a 6-fret window that follows the notes for a wide riff", () => {
    const p = parseRiff(demoRiff); // frets 5–13
    const first = p.events[0]; // fret 5
    // fret 5 is already inside frets 1–6, so the window stays put
    expect(fitWindow(p, first.notes, 1)).toEqual({ start: 1, frets: 6 });
    // coming from higher up, it jumps down to one fret below the note
    expect(fitWindow(p, first.notes, 9)).toEqual({ start: 4, frets: 6 });
    // a note inside the current window keeps it where it is
    const f8 = p.events.find((e) => e.notes[0].f === 8)!;
    expect(fitWindow(p, f8.notes, 4)).toEqual({ start: 4, frets: 6 });
    // a note above the window moves it (clamped so the window ends at fret 15)
    const f12 = p.events.find((e) => e.notes[0].f === 12)!;
    expect(fitWindow(p, f12.notes, 4)).toEqual({ start: 10, frets: 6 });
    // open strings alone leave the window alone
    expect(fitWindow(p, [{ s: 0, f: 0, slide: false }], 7)).toEqual({ start: 7, frets: 6 });
    // no notes: centre on minF
    expect(fitWindow(p, null, 9)).toEqual({ start: 4, frets: 6 });
  });

  it("never runs past fret 15", () => {
    const p = parseRiff(riff(["-2-15-", "------", "------", "------", "------", "------"]));
    expect(fitWindow(p, [{ s: 0, f: 15, slide: false }], 1)).toEqual({ start: 10, frets: 6 });
  });
});

describe("toPhysical", () => {
  it("adds the capo to the frets when the window starts at the nut", () => {
    expect(toPhysical({ start: 1, frets: 5 }, 1)).toEqual({ start: 1, frets: 6 });
  });
  it("shifts the start by the capo higher up", () => {
    expect(toPhysical({ start: 4, frets: 6 }, 1)).toEqual({ start: 5, frets: 6 });
    expect(toPhysical({ start: 4, frets: 6 }, 0)).toEqual({ start: 4, frets: 6 });
  });
});
