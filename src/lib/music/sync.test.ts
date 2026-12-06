import { describe, expect, it } from "vitest";
import type { Song } from "@/lib/song/schema";
import { seedSong } from "./fixtures";
import {
  absSlot,
  buildSyncTiming,
  isCut,
  MAX_LOCAL_STRETCH,
  passOffsets,
  recordTime,
  segmentEnd,
  segmentStats,
  SongSyncSchema,
  syncProblems,
  timelineLines,
  type SongSync,
} from "./sync";

const SLOT = 60 / seedSong.meta.bpm / 4;

// Seed timeline (absolute slots): Intro 0–64, Verse 1 64–96, 96–128, 128–160, 160–192,
// Chorus 192–240, 240–256, 256–304, 304–336, 336–368.
const tl = timelineLines(seedSong);
const LEN = tl.map((l) => l.to - l.from);
const order = tl.map((l) => ({ section: l.section, line: l.line }));
const sync = (starts: number[], end?: number): SongSync => ({
  version: 1,
  createdAt: "2026-12-05T00:00:00.000Z",
  lines: starts.map((start, i) => ({ ...order[i], start })),
  ...(end !== undefined ? { end } : {}),
});
/** Line starts from `first` where line i lasts LEN[i] slots × raws[i] of the song's time. */
const startsFrom = (first: number, raws: number[]) => {
  const out = [first];
  raws.forEach((f, i) => out.push(out[i] + LEN[i] * SLOT * f));
  return out;
};

// Per-line stretches. Median 1.1; line 3 (slots 128–160) is squeezed to 0.6, line 6 (240–256) stretched to 1.3.
// The intro (line 0) is at the overall factor so the first segment isn't squeezed (no join-late skip).
const RAWS = [1.1, 1.1, 1.1, 0.6, 1.1, 1.08, 1.3, 1.1, 1.12];
const STARTS = startsFrom(2, RAWS);

describe("sync timing", () => {
  it("lists lines in timeline order with absolute slots", () => {
    expect(tl).toHaveLength(10);
    expect(tl.map((l) => [l.from, l.to])).toEqual([
      [0, 64], [64, 96], [96, 128], [128, 160], [160, 192], [192, 240], [240, 256], [256, 304], [304, 336], [336, 368],
    ]);
    expect(passOffsets(seedSong)).toEqual([0, 64, 128, 192, 240, 256, 304, 368]);
  });

  it("without a sync, follows song bpm exactly and never cuts", () => {
    const t = buildSyncTiming(seedSong, null);
    expect(t.overall).toBe(1);
    expect(recordTime(t, 0)).toBe(0);
    expect(recordTime(t, absSlot(t, 1, 10))).toBeCloseTo((64 + 10) * SLOT, 9);
    expect(recordTime(t, absSlot(t, 6, 63))).toBeCloseTo(367 * SLOT, 9);
    expect(segmentEnd(t, 100)).toBe(Infinity);
  });

  it("takes the record's overall factor as the median of the per-line stretches", () => {
    const t = buildSyncTiming(seedSong, sync(STARTS));
    expect(t.overall).toBeCloseTo(1.1, 9);
    // an even count averages the middle two
    expect(buildSyncTiming(seedSong, sync(startsFrom(0, [1.0, 1.2, 0.5, 1.4]))).overall).toBeCloseTo(1.1, 9);
    // one tap: nothing to measure, the song's own tempo
    expect(buildSyncTiming(seedSong, sync([3])).overall).toBe(1);
  });

  it("starts every line exactly on its tap", () => {
    const t = buildSyncTiming(seedSong, sync(STARTS));
    tl.forEach((l, i) => expect(recordTime(t, l.from)).toBeCloseTo(STARTS[i], 9));
  });

  it("plays a squeezed line at most 4% faster than overall and cuts its tail", () => {
    const t = buildSyncTiming(seedSong, sync(STARTS));
    const lo = 1.1 / MAX_LOCAL_STRETCH;
    expect(t.anchors[3]).toMatchObject({ slot: 128, raw: expect.closeTo(0.6, 9), factor: expect.closeTo(lo, 9) });
    expect(recordTime(t, 129) - recordTime(t, 128)).toBeCloseTo(SLOT * lo, 9);
    // 32 slots × 0.6 of song time fits 18.15 slots at the clamped factor: slot 18 plays, 19 on is cut
    const fits = (32 * 0.6) / lo;
    expect(isCut(t, 128 + Math.floor(fits))).toBe(false);
    expect(isCut(t, 128 + Math.ceil(fits))).toBe(true);
    expect(segmentEnd(t, 140)).toBeCloseTo(STARTS[4], 9);
    expect(recordTime(t, 160)).toBeCloseTo(STARTS[4], 9);
    expect(segmentStats(t)[3]).toMatchObject({ hold: 0, cutSlots: expect.closeTo(32 - (32 * 0.6) / lo, 9) });
  });

  it("plays a stretched line at most 4% slower than overall, then holds until the next tap", () => {
    const t = buildSyncTiming(seedSong, sync(STARTS));
    const hi = 1.1 * MAX_LOCAL_STRETCH;
    expect(t.anchors[6]).toMatchObject({ slot: 240, raw: expect.closeTo(1.3, 9), factor: expect.closeTo(hi, 9) });
    expect(isCut(t, 255)).toBe(false);
    expect(recordTime(t, 255)).toBeCloseTo(STARTS[6] + 15 * SLOT * hi, 9);
    expect(segmentStats(t)[6]).toMatchObject({ cutSlots: 0, hold: expect.closeTo(16 * SLOT * (1.3 - hi), 9) });
    // normal variation (within 4%) is played as is
    expect(t.anchors[5].factor).toBeCloseTo(1.08, 9);
    expect(t.skipBefore).toBe(0);
  });

  it("plays the part before the first tap at the overall factor and leaves the rest as lead-in", () => {
    const s: SongSync = { ...sync([]), lines: [1, 2, 3].map((k) => ({ ...order[k], start: 30 + (k - 1) * 32 * SLOT * 1.2 })) };
    const t = buildSyncTiming(seedSong, s);
    expect(t.overall).toBeCloseTo(1.2, 9);
    expect(recordTime(t, 0)).toBeCloseTo(30 - 64 * SLOT * 1.2, 9);
    expect(recordTime(t, 64)).toBeCloseTo(30, 9);
  });

  it("after the last tap, plays on at the overall factor", () => {
    const t = buildSyncTiming(seedSong, sync(STARTS.slice(0, 4)));
    expect(recordTime(t, 200) - recordTime(t, 199)).toBeCloseTo(SLOT * t.overall, 9);
    expect(segmentEnd(t, 200)).toBe(Infinity);
  });

  it("keeps `end` for a tapped last line unless it would cut that line short", () => {
    const last = STARTS[9];
    const ok = buildSyncTiming(seedSong, sync(STARTS, last + 32 * SLOT * 1.2));
    expect(ok.anchors.map((a) => a.slot).at(-1)).toBe(368);
    expect(recordTime(ok, 368)).toBeCloseTo(last + 32 * SLOT * 1.2, 9);
    const early = buildSyncTiming(seedSong, sync(STARTS, last + 32 * SLOT * 0.7));
    expect(early.anchors.map((a) => a.slot).at(-1)).toBe(336);
    // `end` only applies when the last line was tapped
    expect(buildSyncTiming(seedSong, sync(STARTS.slice(0, 3), 999)).anchors.map((a) => a.slot)).toEqual([0, 64, 96]);
  });

  it("keeps every tap, however far off, instead of dropping anchors", () => {
    const t = buildSyncTiming(seedSong, sync(STARTS));
    expect(t.anchors.map((a) => a.slot)).toEqual(tl.map((l) => l.from));
  });

  it("skips instrumental-line taps when the song has lyrics", () => {
    const song: Song = {
      ...seedSong,
      sections: seedSong.sections.map((sec, si) => ({
        ...sec,
        lines: sec.lines.map((l, li) => ({ ...l, lyric: si === 0 || (si === 2 && li === 1) ? "" : "walk the river road" })),
      })),
    };
    const t = buildSyncTiming(song, sync(STARTS));
    // the intro is kept as the first anchor; the Chorus turn (240) is placed by the music
    expect(t.anchors.map((a) => a.slot)).toEqual([0, 64, 96, 128, 160, 192, 256, 304, 336]);
  });

  it("ignores taps for missing lines and starts that go backwards", () => {
    // 2 → 16 → 30: both segments at the same stretch, so the first one isn't squeezed
    const s = sync([2, 16, 10, 30]);
    s.lines.push({ section: 9, line: 0, start: 50 });
    const t = buildSyncTiming(seedSong, s);
    expect(t.anchors.map((a) => a.slot)).toEqual([0, 64, 128]);
    expect(syncProblems(seedSong, s)).toEqual(["lines[4]: no line 0 in section 9"]);
  });

  it("joins late when the record's intro is shorter: skips the start instead of rushing it", () => {
    // the intro (slots 0–64) gets half its musical time; every other line is at 1.1 → overall 1.1
    const starts = startsFrom(2, [0.5, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1]);
    const t = buildSyncTiming(seedSong, sync(starts));
    expect(t.overall).toBeCloseTo(1.1, 9);
    // the first anchor moves forward to where the overall tempo reaches the next anchor exactly on time
    const s0 = 64 - (starts[1] - starts[0]) / (SLOT * 1.1);
    expect(s0).toBeCloseTo(64 - (64 * 0.5) / 1.1, 9);
    expect(t.skipBefore).toBeCloseTo(s0, 9);
    expect(t.anchors[0]).toMatchObject({ slot: expect.closeTo(s0, 9), sec: 2, raw: expect.closeTo(1.1, 9), factor: expect.closeTo(1.1, 9) });
    expect(t.anchors.slice(1).map((a) => a.slot)).toEqual(tl.slice(1).map((l) => l.from));
    // slots before s0 are cut; from s0 on the intro plays at the overall tempo, with no cut and no hold
    for (let k = 0; k < Math.ceil(s0); k++) expect(isCut(t, k)).toBe(true);
    for (let k = Math.ceil(s0); k < 64; k++) expect(isCut(t, k)).toBe(false);
    expect(recordTime(t, s0)).toBeCloseTo(2, 9);
    expect(recordTime(t, 50) - recordTime(t, 49)).toBeCloseTo(SLOT * 1.1, 9);
    expect(recordTime(t, 64)).toBeCloseTo(starts[1], 9);
    expect(segmentEnd(t, 50)).toBeCloseTo(starts[1], 9);
    expect(segmentStats(t)[0]).toMatchObject({ hold: expect.closeTo(0, 9), cutSlots: expect.closeTo(0, 9) });
    // a first segment within 4% of the overall tempo keeps its anchor at slot 0
    const mild = buildSyncTiming(seedSong, sync(startsFrom(2, [1.1 / 1.03, 1.1, 1.1, 1.1])));
    expect(mild.skipBefore).toBe(0);
    expect(mild.anchors[0].slot).toBe(0);
  });

  it("validates the sync.json shape", () => {
    expect(SongSyncSchema.safeParse(sync([1, 2])).success).toBe(true);
    // `sung` (when the singer starts the line) is optional
    expect(SongSyncSchema.safeParse({ ...sync([1]), lines: [{ ...order[0], start: 1, sung: 0.6 }] }).success).toBe(true);
    expect(SongSyncSchema.safeParse({ ...sync([1]), lines: [{ ...order[0], start: 1, sung: -1 }] }).success).toBe(false);
    expect(SongSyncSchema.safeParse({ version: 2, createdAt: "x", lines: [] }).success).toBe(false);
    expect(SongSyncSchema.safeParse({ version: 1, createdAt: "x", lines: [{ section: 0, line: 0, start: -1 }] }).success).toBe(false);
  });
});
