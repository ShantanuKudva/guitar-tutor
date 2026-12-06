import { describe, expect, it } from "vitest";
import { meterForV2Length, migrateRiff, migrateSong, parseRiffV1, riffV2toV3, songVersion, type RiffV1 } from "./migrate";
import { SongSchema, formatSongErrors, validateSong, type Song } from "./schema";
import { riffEvents } from "@/lib/music/tab";
import { noteTimes } from "@/lib/music/timeline";
import { demoRiffV1 } from "@/lib/music/fixtures";
import golden from "@/lib/music/__fixtures__/play-html-golden.json";
// The bundled seed song as it was stored before format v2 (tab rows). Original demo music.
import seedV1 from "./__fixtures__/seed-v1.json";
// The seed as stored now (format v3, ticks).
import seedV3 from "../../../seed/songs/capo-study-no-1/song.json";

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

/** The seed as format v2 (16th-note slots): the stored v3 seed with every tick divided by 6. */
function seedAsV2() {
  const s = structuredClone(seedV3) as unknown as Record<string, unknown> & {
    meta: Record<string, unknown>;
    riffs: { length: number; chords: { slot: number }[]; notes: { slot: number }[] }[];
    sections: { lines: { fromSlot: number; toSlot: number }[] }[];
  };
  s.formatVersion = 2;
  delete s.meta.timeSignature;
  delete s.meta.ticksPerBeat;
  for (const r of s.riffs) {
    r.length /= 6;
    r.chords.forEach((c) => (c.slot /= 6));
    r.notes.forEach((n) => (n.slot /= 6));
  }
  for (const sec of s.sections) for (const l of sec.lines) [l.fromSlot, l.toSlot] = [l.fromSlot / 6, l.toSlot / 6];
  return s;
}

/** v2 timing straight from a v2 song's JSON: (riff start + slot) × 60 / (bpm × 4). */
function v2Seconds(song: ReturnType<typeof seedAsV2>) {
  const bpm = song.meta.bpm as number;
  const byId = new Map((song.riffs as unknown as { id: string; length: number; notes: { slot: number }[] }[]).map((r) => [r.id, r]));
  const out: number[] = [];
  let start = 0;
  for (const a of song.arrangement as { riffId: string }[]) {
    const r = byId.get(a.riffId)!;
    for (const n of r.notes) out.push(((start + n.slot) * 60) / (bpm * 4));
    start += r.length;
  }
  return out;
}

describe("migrateRiff / migrateSong", () => {
  it("turns the v1 seed into exactly the stored v3 seed", () => {
    const out = migrateSong(structuredClone(seedV1));
    expect(out).toEqual(seedV3);
  });

  it("turns a v2 song into v3: every slot × 6, 4/4, 24 ticks per quarter", () => {
    const v2 = seedAsV2();
    const out = migrateSong(structuredClone(v2)) as unknown as Song;
    expect(out).toEqual(seedV3);
    expect(out.formatVersion).toBe(3);
    expect(out.meta.timeSignature).toEqual({ beats: 4, unit: 4 });
    expect(out.meta.ticksPerBeat).toBe(24);
    expect(out.riffs[0].length).toBe(v2.riffs[0].length * 6);
    expect(out.sections[1].lines[1].fromSlot).toBe(v2.sections[1].lines[1].fromSlot * 6);
  });

  it("keeps every note's start time in seconds exactly the same (v2 → v3), at any tempo", () => {
    const v2 = seedAsV2();
    for (const bpm of [76, 60, 155, 31]) {
      v2.meta.bpm = bpm;
      const before = v2Seconds(v2);
      const after = noteTimes(SongSchema.parse(structuredClone(v2)));
      expect(after.map((n) => n.seconds)).toEqual(before);
      expect(after).toHaveLength(191);
    }
  });

  it("gives a v2 riff that isn't whole 4/4 bars its own meter, so the timing stays and the riff validates", () => {
    expect(meterForV2Length(64)).toBeUndefined();
    expect(meterForV2Length(12)).toEqual({ beats: 3, unit: 4 });
    expect(meterForV2Length(24)).toEqual({ beats: 3, unit: 4 });
    expect(meterForV2Length(8)).toEqual({ beats: 2, unit: 4 });
    expect(meterForV2Length(20)).toEqual({ beats: 5, unit: 4 });
    expect(meterForV2Length(28)).toEqual({ beats: 7, unit: 4 });
    const v2 = seedAsV2();
    v2.riffs[2].length = 12; // "turn" cut to 3 beats, as a v2 GP import of a 3/4 bar could be
    v2.riffs[2].notes = v2.riffs[2].notes.filter((n) => n.slot < 12);
    for (const sec of v2.sections) for (const l of sec.lines as { riffId?: string; toSlot: number }[]) if (l.riffId === "turn") l.toSlot = 12;
    const r = SongSchema.safeParse(structuredClone(v2));
    if (!r.success) throw new Error(formatSongErrors(r.error).join("\n"));
    expect(r.data.riffs[2]).toMatchObject({ length: 72, timeSignature: { beats: 3, unit: 4 } });
    expect(noteTimes(r.data).map((n) => n.seconds)).toEqual(v2Seconds(v2));
  });

  it("reads the version from formatVersion, else from the tick grid or the riff shape", () => {
    expect(songVersion({ formatVersion: 3 })).toBe(3);
    expect(songVersion({ formatVersion: 2 })).toBe(2);
    expect(songVersion({ meta: { ticksPerBeat: 24 }, riffs: [{ notes: [] }] })).toBe(3);
    expect(songVersion({ meta: {}, riffs: [{ notes: [] }] })).toBe(2);
    expect(songVersion({ meta: {}, riffs: [{ rows: [] }] })).toBe(1);
  });

  it("converts a riff still written as v1 tab rows inside a v3 song, leaving the v3 riffs alone", () => {
    const song = structuredClone(seedV3) as unknown as { riffs: unknown[] };
    song.riffs[3] = demoRiffV1;
    const out = migrateSong(song) as unknown as Song;
    expect(out.riffs[0]).toEqual(seedV3.riffs[0]);
    expect(out.riffs[3]).toEqual(riffV2toV3(migrateRiff(demoRiffV1)));
    expect((out.riffs[3] as { length: number }).length).toBe(192);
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

  it("is a no-op on v3 songs and leaves non-objects alone", () => {
    expect(migrateSong(seedV3)).toBe(seedV3);
    expect(migrateSong(null)).toBe(null);
    expect(migrateSong("x")).toBe("x");
  });

  it("runs inside SongSchema, so a v1 song still validates and comes back as v3", () => {
    const r = SongSchema.safeParse(structuredClone(seedV1));
    if (!r.success) throw new Error(formatSongErrors(r.error).join("\n"));
    expect(r.data.formatVersion).toBe(3);
    expect(r.data.riffs[0].notes.length).toBeGreaterThan(0);
    expect(validateSong(structuredClone(seedV1)).ok).toBe(true);
  });
});
