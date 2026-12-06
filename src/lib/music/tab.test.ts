import { describe, expect, it } from "vitest";
import { parseRiff, riffEvents } from "./tab";
import { demoRiff, riffById } from "./fixtures";
// Output of catalogue/pages/play.html's original parse() on the seed riffs and the demo riff (v1 tab rows).
// The seed and the demo are stored as v3 notes now (ticks, 6 per 16th), so these check that both
// migrations kept every event: a golden 16th-note slot s is tick 6s.
import golden from "./__fixtures__/play-html-golden.json";

type Golden = Record<string, { total: number; minF: number; maxF: number; events: [number, number, string][] }>;
const G = golden as unknown as Golden;

const fmt = (notes: { s: number; f: number; slide: boolean; from?: number }[]) =>
  notes.map((n) => `${n.s}:${n.f}${n.slide ? `/${n.from}` : ""}`).join(" ");

const T = 6; // ticks per v2 slot

describe("parseRiff (v3 notes)", () => {
  it("gives the study riff 384 ticks (four 4/4 bars) with chord changes on 16th slots 0/16/24/32/48/56", () => {
    const p = parseRiff(riffById("study"));
    expect(p.total).toBe(64 * T);
    expect(p.barTicks).toBe(96);
    expect(p.meter).toEqual({ beats: 4, unit: 4 });
    expect(p.segments.map((s) => s.startSlot)).toEqual([0, 16, 24, 32, 48, 56].map((x) => x * T));
    expect(p.segments.map((s) => s.slots)).toEqual([16, 8, 8, 16, 8, 8].map((x) => x * T));
  });

  it("takes the meter it is given, and a riff's own timeSignature over it", () => {
    const riff = { id: "w", name: "w", length: 72, chords: [{ name: "Em", slot: 0 }], notes: [{ slot: 0, string: 5, fret: 0 }] };
    expect(parseRiff(riff, { beats: 3, unit: 4 }).barTicks).toBe(72);
    expect(parseRiff({ ...riff, timeSignature: { beats: 6, unit: 8 } }, { beats: 4, unit: 4 }).meter).toEqual({ beats: 6, unit: 8 });
  });

  it.each(["study", "lift", "turn", "close"])("plays the same events as play.html parse() for %s", (id) => {
    const p = parseRiff(riffById(id));
    expect(p.total).toBe(G[id].total * T);
    expect(p.minF).toBe(G[id].minF);
    expect(p.maxF).toBe(G[id].maxF);
    expect(p.events.map((e) => [e.slot, fmt(e.notes)])).toEqual(G[id].events.map(([, slot, notes]) => [slot * T, notes]));
  });

  it("reads a slide from the note data (B string 1→3 at the end of the G bar in the study riff)", () => {
    const p = parseRiff(riffById("study"));
    const slides = p.events.filter((e) => e.notes.some((n) => n.slide));
    expect(slides).toHaveLength(1);
    expect(slides[0].slot).toBe(30 * T);
    expect(slides[0].notes).toEqual([{ s: 1, f: 3, slide: true, from: 1 }]);
    expect(p.chordAtSlot(slides[0].slot)).toBe("G");
  });

  it("keeps two-digit frets and slides (demo riff)", () => {
    const p = parseRiff(demoRiff);
    expect(p.events.map((e) => [e.slot, fmt(e.notes)])).toEqual(G.demo.events.map(([, slot, notes]) => [slot * T, notes]));
    expect(p.total).toBe(32 * T);
    expect(p.minF).toBe(5);
    expect(p.maxF).toBe(13);
    const slide = p.events.find((e) => e.notes.some((n) => n.slide))!;
    expect(slide.notes[0]).toEqual({ s: 0, f: 10, slide: true, from: 8 });
  });

  it("groups notes by tick, string order inside a tick, and passes tie, mute, bend and duration through", () => {
    const events = riffEvents({
      notes: [
        { slot: 0, string: 1, fret: 1 },
        { slot: 0, string: 4, fret: 0 },
        { slot: 6, string: 1, fret: 3 }, // neighbouring 16th on the same string: just another note
        { slot: 8, string: 1, fret: 3, tie: true }, // a triplet tick
        { slot: 18, string: 5, fret: 0, mute: true },
        { slot: 24, string: 2, fret: 7, bend: { amount: 2, release: true }, duration: 12 },
      ],
    });
    expect(events).toEqual([
      { slot: 0, notes: [{ s: 1, f: 1, slide: false }, { s: 4, f: 0, slide: false }] },
      { slot: 6, notes: [{ s: 1, f: 3, slide: false }] },
      { slot: 8, notes: [{ s: 1, f: 3, slide: false, tie: true }] },
      { slot: 18, notes: [{ s: 5, f: 0, slide: false, mute: true }] },
      { slot: 24, notes: [{ s: 2, f: 7, slide: false, bend: { amount: 2, release: true }, duration: 12 }] },
    ]);
  });

  it("chordAtSlot returns the chord whose slot is at or before the given slot", () => {
    const p = parseRiff(riffById("study"));
    expect(p.chordAtSlot(0)).toBe("Am");
    expect(p.chordAtSlot(16 * T)).toBe("F");
    expect(p.chordAtSlot(24 * T - 1)).toBe("F");
    expect(p.chordAtSlot(24 * T)).toBe("G");
    expect(p.chordAtSlot(48 * T - 1)).toBe("Am");
    expect(p.chordAtSlot(50 * T)).toBe("C");
    expect(p.chordAtSlot(64 * T - 1)).toBe("G");
  });

  it("gives an all-open riff minF and maxF of 0, and ignores muted notes for the range", () => {
    const p = parseRiff({
      id: "open",
      name: "open",
      length: 96,
      chords: [{ name: "Em", slot: 0 }],
      notes: [
        { slot: 0, string: 0, fret: 0 },
        { slot: 12, string: 3, fret: 9, mute: true },
        { slot: 18, string: 5, fret: 0 },
      ],
    });
    expect(p.minF).toBe(0);
    expect(p.maxF).toBe(0);
    expect(p.events.map((e) => e.slot)).toEqual([0, 12, 18]);
  });
});
