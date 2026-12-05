import { describe, expect, it } from "vitest";
import { parseRiff } from "./tab";
import { demoRiff, riffById } from "./fixtures";
// Output of catalogue/pages/play.html's original parse() on the seed riffs and the demo riff.
import golden from "./__fixtures__/play-html-golden.json";

type Golden = Record<string, { total: number; minF: number; maxF: number; events: [number, number, string][] }>;
const G = golden as unknown as Golden;

const fmt = (notes: { s: number; f: number; slide: boolean; from?: number }[]) =>
  notes.map((n) => `${n.s}:${n.f}${n.slide ? `/${n.from}` : ""}`).join(" ");

describe("parseRiff", () => {
  it("quantises the study riff to 64 slots with chord changes on 0/16/24/32/48", () => {
    const riff = riffById("study");
    const p = parseRiff(riff);
    expect(p.total).toBe(64);
    const changeSlots = riff.chords.map((c) => p.events.find((e) => e.col >= c.col)!.slot);
    expect(changeSlots.slice(0, 5)).toEqual([0, 16, 24, 32, 48]);
    expect(p.segments.map((s) => s.startSlot)).toEqual([0, 16, 24, 32, 48, 56]);
  });

  it.each(["study", "lift", "turn", "close"])("matches play.html parse() exactly for %s", (id) => {
    const p = parseRiff(riffById(id));
    expect(p.total).toBe(G[id].total);
    expect(p.minF).toBe(G[id].minF);
    expect(p.maxF).toBe(G[id].maxF);
    expect(p.events.map((e) => [e.col, e.slot, fmt(e.notes)])).toEqual(G[id].events);
  });

  it("parses a slide (B string 1/3 at the end of the G bar in the study riff)", () => {
    const p = parseRiff(riffById("study"));
    const slides = p.events.filter((e) => e.notes.some((n) => n.slide));
    expect(slides).toHaveLength(1);
    expect(slides[0].col).toBe(32);
    expect(slides[0].slot).toBe(30);
    expect(slides[0].notes).toEqual([{ s: 1, f: 3, slide: true, from: 1 }]);
    expect(p.chordAt(slides[0].col)).toBe("G");
  });

  it("parses two-digit frets and slides (demo riff)", () => {
    const p = parseRiff(demoRiff);
    expect(p.events.map((e) => [e.col, e.slot, fmt(e.notes)])).toEqual(G.demo.events);
    expect(p.total).toBe(32);
    expect(p.minF).toBe(5);
    expect(p.maxF).toBe(13);
    const slide = p.events.find((e) => e.notes.some((n) => n.slide))!;
    expect(slide.col).toBe(64);
    expect(slide.notes[0]).toEqual({ s: 0, f: 10, slide: true, from: 8 });
    // the second digit of a two-digit fret is not its own note
    expect(p.events.find((e) => e.col === 43)!.notes).toEqual([{ s: 3, f: 10, slide: false }]);
    expect(p.events.some((e) => e.col === 44)).toBe(false);
  });

  it("starts a new fret on the character after a two-digit fret", () => {
    const p = parseRiff({
      id: "x",
      name: "x",
      rows: ["--1215-123|", ...Array(5).fill("----------|")],
      chords: [{ name: "A", col: 2 }],
      slots: [8],
    });
    expect(p.events.map((e) => [e.col, e.notes[0].f])).toEqual([
      [2, 12],
      [4, 15],
      [7, 12],
      [9, 3],
    ]);
  });

  it("chordAt returns the chord whose column is at or before the given column", () => {
    const p = parseRiff(riffById("study"));
    expect(p.chordAt(0)).toBe("Am");
    expect(p.chordAt(18)).toBe("F");
    expect(p.chordAt(25)).toBe("F");
    expect(p.chordAt(26)).toBe("G");
    expect(p.chordAt(52)).toBe("C");
    expect(p.chordAt(60)).toBe("G");
    expect(p.chordAtSlot(20)).toBe("F");
    expect(p.chordAtSlot(47)).toBe("Am");
    expect(p.chordAtSlot(63)).toBe("G");
  });

  it("gives an all-open riff minF and maxF of 0", () => {
    const p = parseRiff({
      id: "open",
      name: "open",
      slots: [4],
      chords: [{ name: "Em", col: 0 }],
      rows: ["0---", "----", "----", "----", "----", "--0-"],
    });
    expect(p.minF).toBe(0);
    expect(p.maxF).toBe(0);
    expect(p.events.map((e) => e.slot)).toEqual([0, 3]); // col 2 of 3 → round(2/3 · 4)
  });
});
