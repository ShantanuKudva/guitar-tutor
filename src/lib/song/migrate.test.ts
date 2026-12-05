import { describe, expect, it } from "vitest";
import { migrateRiff, migrateSong, parseRiffV1, type RiffV1 } from "./migrate";
import { SongSchema, formatSongErrors, validateSong } from "./schema";
import { riffEvents } from "@/lib/music/tab";
import { demoRiffV1 } from "@/lib/music/fixtures";
import golden from "@/lib/music/__fixtures__/play-html-golden.json";
// The bundled seed song as it was stored before format v2 (tab rows). Original demo music.
import seedV1 from "./__fixtures__/seed-v1.json";
import seedV2 from "../../../seed/songs/capo-study-no-1/song.json";

type Golden = Record<string, { total: number; events: [number, number, string][] }>;
const G = golden as unknown as Golden;
const fmt = (notes: { s: number; f: number; slide: boolean; from?: number }[]) =>
  notes.map((n) => `${n.s}:${n.f}${n.slide ? `/${n.from}` : ""}`).join(" ");

/** Every note of the v1 parse and of the migrated v2 events, as comparable strings. */
const v1Keys = (r: RiffV1) => parseRiffV1(structuredClone(r)).events.flatMap((e) => e.notes.map((n) => `${e.slot}|${n.s}|${n.f}|${n.slide ? n.from : ""}`));
const v2Keys = (r: RiffV1) => riffEvents(migrateRiff(structuredClone(r))).flatMap((e) => e.notes.map((n) => `${e.slot}|${n.s}|${n.f}|${n.slide ? n.from : ""}`));

const v1 = (rows: string[], chords: RiffV1["chords"], slots: number[]): RiffV1 => ({ id: "x", name: "x", rows, chords, slots });
const blank = (w: number) => "-".repeat(w - 1) + "|";

describe("parseRiffV1 (the v1 tab parser, kept for migration)", () => {
  it.each(["study", "lift", "turn", "close"])("matches play.html parse() exactly for %s", (id) => {
    const riff = (seedV1.riffs as RiffV1[]).find((r) => r.id === id)!;
    const p = parseRiffV1(riff);
    expect(p.total).toBe(G[id].total);
    expect(p.events.map((e) => [e.col, e.slot, fmt(e.notes)])).toEqual(G[id].events);
  });

  it("matches play.html for the demo riff (two-digit frets, a slide)", () => {
    const p = parseRiffV1(demoRiffV1);
    expect(p.events.map((e) => [e.col, e.slot, fmt(e.notes)])).toEqual(G.demo.events);
    expect(p.events.find((e) => e.col === 43)!.notes).toEqual([{ s: 3, f: 10, slide: false }]);
    expect(p.events.some((e) => e.col === 44)).toBe(false);
  });

  it("starts a new fret on the character after a two-digit fret, and reads neighbouring digits as one fret", () => {
    const p = parseRiffV1(v1(["--1215-123|", ...Array(5).fill(blank(11))], [{ name: "A", col: 2 }], [8]));
    expect(p.events.map((e) => [e.col, e.notes[0].f])).toEqual([
      [2, 12],
      [4, 15],
      [7, 12],
      [9, 3],
    ]);
  });
});

describe("migrateRiff / migrateSong", () => {
  it("turns the v1 seed into exactly the stored v2 seed", () => {
    const out = migrateSong(structuredClone(seedV1));
    expect(out).toEqual(seedV2);
  });

  it("keeps every note of the seed on the same slot, string and fret as the v1 parser", () => {
    for (const r of seedV1.riffs as RiffV1[]) expect(v2Keys(r)).toEqual(v1Keys(r));
  });

  it("keeps two-digit frets and slides (demo riff)", () => {
    expect(v2Keys(demoRiffV1)).toEqual(v1Keys(demoRiffV1));
    const m = migrateRiff(demoRiffV1);
    expect(m.length).toBe(32);
    expect(m.chords).toEqual([
      { name: "Am", slot: 0 },
      { name: "Am", slot: 16 },
    ]);
    expect(m.notes.filter((n) => n.fret >= 10)).toHaveLength(7);
    expect(m.notes.find((n) => n.slide)).toEqual({ slot: 30, string: 0, fret: 10, slide: { from: 8 } });
  });

  it("migrates a loose (not strict-grid) riff with the same rounding as before", () => {
    const r = v1(["0---", "----", "----", "----", "----", "--0-"], [{ name: "Em", col: 0 }], [4]);
    expect(migrateRiff(r).notes).toEqual([
      { slot: 0, string: 0, fret: 0 },
      { slot: 3, string: 5, fret: 0 }, // col 2 of 3 → round(2/3 · 4)
    ]);
  });

  it("derives chord slots from the v1 slot counts", () => {
    const r = (seedV1.riffs as RiffV1[])[0];
    expect(migrateRiff(r).chords.map((c) => c.slot)).toEqual([0, 16, 24, 32, 48, 56]);
    expect(migrateRiff(r).length).toBe(64);
  });

  it("is a no-op on v2 songs and leaves non-objects alone", () => {
    expect(migrateSong(seedV2)).toBe(seedV2);
    expect(migrateSong(null)).toBe(null);
    expect(migrateSong("x")).toBe("x");
  });

  it("runs inside SongSchema, so a v1 song still validates and comes back as v2", () => {
    const r = SongSchema.safeParse(structuredClone(seedV1));
    if (!r.success) throw new Error(formatSongErrors(r.error).join("\n"));
    expect(r.data.formatVersion).toBe(2);
    expect(r.data.riffs[0].notes.length).toBeGreaterThan(0);
    expect(validateSong(structuredClone(seedV1)).ok).toBe(true);
  });
});
