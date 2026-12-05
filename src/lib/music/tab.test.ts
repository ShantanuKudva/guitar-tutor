import { describe, expect, it } from "vitest";
import { parseRiff, riffEvents } from "./tab";
import { demoRiff, riffById } from "./fixtures";
// Output of catalogue/pages/play.html's original parse() on the seed riffs and the demo riff (v1 tab rows).
// The seed and the demo are stored as v2 notes now, so these check that migration kept every event.
import golden from "./__fixtures__/play-html-golden.json";

type Golden = Record<string, { total: number; minF: number; maxF: number; events: [number, number, string][] }>;
const G = golden as unknown as Golden;

const fmt = (notes: { s: number; f: number; slide: boolean; from?: number }[]) =>
  notes.map((n) => `${n.s}:${n.f}${n.slide ? `/${n.from}` : ""}`).join(" ");

describe("parseRiff (v2 notes)", () => {
  it("gives the study riff 64 slots with chord changes on 0/16/24/32/48/56", () => {
    const p = parseRiff(riffById("study"));
    expect(p.total).toBe(64);
    expect(p.segments.map((s) => s.startSlot)).toEqual([0, 16, 24, 32, 48, 56]);
    expect(p.segments.map((s) => s.slots)).toEqual([16, 8, 8, 16, 8, 8]);
  });

  it.each(["study", "lift", "turn", "close"])("plays the same events as play.html parse() for %s", (id) => {
    const p = parseRiff(riffById(id));
    expect(p.total).toBe(G[id].total);
    expect(p.minF).toBe(G[id].minF);
    expect(p.maxF).toBe(G[id].maxF);
    expect(p.events.map((e) => [e.slot, fmt(e.notes)])).toEqual(G[id].events.map(([, slot, notes]) => [slot, notes]));
  });

  it("reads a slide from the note data (B string 1→3 at the end of the G bar in the study riff)", () => {
    const p = parseRiff(riffById("study"));
    const slides = p.events.filter((e) => e.notes.some((n) => n.slide));
    expect(slides).toHaveLength(1);
    expect(slides[0].slot).toBe(30);
    expect(slides[0].notes).toEqual([{ s: 1, f: 3, slide: true, from: 1 }]);
    expect(p.chordAtSlot(slides[0].slot)).toBe("G");
  });

  it("keeps two-digit frets and slides (demo riff)", () => {
    const p = parseRiff(demoRiff);
    expect(p.events.map((e) => [e.slot, fmt(e.notes)])).toEqual(G.demo.events.map(([, slot, notes]) => [slot, notes]));
    expect(p.total).toBe(32);
    expect(p.minF).toBe(5);
    expect(p.maxF).toBe(13);
    const slide = p.events.find((e) => e.notes.some((n) => n.slide))!;
    expect(slide.notes[0]).toEqual({ s: 0, f: 10, slide: true, from: 8 });
  });

  it("groups notes by slot, string order inside a slot, and passes tie and mute through", () => {
    const events = riffEvents({
      notes: [
        { slot: 0, string: 1, fret: 1 },
        { slot: 0, string: 4, fret: 0 },
        { slot: 1, string: 1, fret: 3 }, // neighbouring 16th on the same string: just another note
        { slot: 2, string: 1, fret: 3, tie: true },
        { slot: 3, string: 5, fret: 0, mute: true },
      ],
    });
    expect(events).toEqual([
      { slot: 0, notes: [{ s: 1, f: 1, slide: false }, { s: 4, f: 0, slide: false }] },
      { slot: 1, notes: [{ s: 1, f: 3, slide: false }] },
      { slot: 2, notes: [{ s: 1, f: 3, slide: false, tie: true }] },
      { slot: 3, notes: [{ s: 5, f: 0, slide: false, mute: true }] },
    ]);
  });

  it("chordAtSlot returns the chord whose slot is at or before the given slot", () => {
    const p = parseRiff(riffById("study"));
    expect(p.chordAtSlot(0)).toBe("Am");
    expect(p.chordAtSlot(16)).toBe("F");
    expect(p.chordAtSlot(23)).toBe("F");
    expect(p.chordAtSlot(24)).toBe("G");
    expect(p.chordAtSlot(47)).toBe("Am");
    expect(p.chordAtSlot(50)).toBe("C");
    expect(p.chordAtSlot(63)).toBe("G");
  });

  it("gives an all-open riff minF and maxF of 0, and ignores muted notes for the range", () => {
    const p = parseRiff({
      id: "open",
      name: "open",
      length: 4,
      chords: [{ name: "Em", slot: 0 }],
      notes: [
        { slot: 0, string: 0, fret: 0 },
        { slot: 2, string: 3, fret: 9, mute: true },
        { slot: 3, string: 5, fret: 0 },
      ],
    });
    expect(p.minF).toBe(0);
    expect(p.maxF).toBe(0);
    expect(p.events.map((e) => e.slot)).toEqual([0, 2, 3]);
  });
});
