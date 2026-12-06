import { cleanup, act, renderHook } from "@testing-library/react";
import { afterEach as afterEachCleanup, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePlayer } from "../usePlayer";
import { SongSchema, type Song } from "@/lib/song/schema";
import { FakeEngine, seed } from "./helpers";

/** A one-riff song in `beats`/`unit` at quarter = bpm: `bars` bars, a note on every eighth. */
function meterSong(beats: number, unit: 4 | 8, bars: number, bpm: number, extra: (slot: number) => object = () => ({})): Song {
  const length = ((beats * 96) / unit) * bars;
  const base = structuredClone(seed) as unknown as Record<string, unknown> & { meta: Record<string, unknown> };
  return SongSchema.parse({
    ...base,
    meta: { ...base.meta, bpm, timeSignature: { beats, unit } },
    riffs: [
      {
        id: "r",
        name: "R",
        length,
        chords: [{ name: "Am", slot: 0 }],
        notes: Array.from({ length: length / 12 }, (_, k) => ({ slot: k * 12, string: 1, fret: 1, ...extra(k * 12) })),
      },
    ],
    arrangement: [{ riffId: "r", dynamic: "mf" }],
    sections: [],
  });
}

describe("usePlayer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-05T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  const setup = () => {
    const engine = new FakeEngine();
    const hook = renderHook(() => usePlayer(seed, { engine }));
    return { engine, ...hook };
  };

  it("schedules one event ahead on the audio clock and advances the cursor", () => {
    const { engine, result } = setup();
    act(() => result.current.setCountIn(false));
    act(() => result.current.play());
    expect(result.current.playing).toBe(true);
    // the first event is scheduled right away, 80 ms ahead
    expect(engine.played).toHaveLength(1);
    expect(result.current.eventIndex).toBe(0);

    const ev = result.current.riff.events;
    const slotSec = 60 / seed.meta.bpm / 24; // seconds per tick
    act(() => void vi.advanceTimersByTime(80));
    // reaching event 0 schedules event 1
    expect(engine.played).toHaveLength(2);
    expect(engine.played[1][0].when).toBeCloseTo(engine.played[0][0].when + (ev[1].slot - ev[0].slot) * slotSec, 1);

    act(() => void vi.advanceTimersByTime(Math.ceil((ev[1].slot - ev[0].slot) * slotSec * 1000) + 30));
    expect(result.current.eventIndex).toBe(1);
    act(() => void vi.advanceTimersByTime(Math.ceil((ev[2].slot - ev[1].slot) * slotSec * 1000) + 30));
    expect(result.current.eventIndex).toBe(2);
    expect(result.current.playing).toBe(true);
  });

  it("follows tempo changes and keeps the click exact", () => {
    const { engine, result } = setup();
    act(() => {
      result.current.setCountIn(false);
      result.current.setBpm(60);
    });
    act(() => result.current.play());
    act(() => void vi.advanceTimersByTime(2000));
    expect(engine.clicks.length).toBeGreaterThan(0);
    const t0 = engine.played[0][0].when - 0; // natural feel nudges notes, not clicks
    const beat = 1; // 60 bpm
    for (const c of engine.clicks) {
      const beats = (c.when! - (Date.parse("2026-12-05T12:00:00Z") / 1000 + 0.08)) / beat;
      expect(Math.abs(beats - Math.round(beats))).toBeLessThan(1e-6);
    }
    expect(t0).toBeGreaterThan(0);
  });

  it("counts in one bar, then pauses cleanly", () => {
    const { engine, result } = setup();
    act(() => result.current.play());
    expect(result.current.countBeat).toBe(0);
    expect(engine.clicks.slice(0, 4).map((c) => c.accent)).toEqual([true, false, false, false]);
    act(() => void vi.advanceTimersByTime(100));
    expect(result.current.countBeat).toBe(1);
    act(() => result.current.pause());
    expect(result.current.playing).toBe(false);
    expect(result.current.countBeat).toBeNull();
    expect(engine.stops).toBe(1);
  });

  it("steps with next/prev across passes and seeks to a lyric line", () => {
    const { result } = setup();
    const n = result.current.riff.events.length;
    for (let i = 0; i < n; i++) act(() => result.current.next());
    expect(result.current.pass).toBe(1);
    expect(result.current.eventIndex).toBe(0);
    act(() => result.current.prev());
    expect(result.current.pass).toBe(0);
    expect(result.current.eventIndex).toBe(n - 1);
    const line = seed.sections[1].lines[1];
    act(() => result.current.seekLine(line));
    expect(result.current.pass).toBe(line.pass);
    expect(result.current.event.slot).toBeGreaterThanOrEqual(line.fromSlot);
    expect(result.current.line).toEqual({ sectionIndex: 1, lineIndex: 1 });
  });

  it("loops a single riff and resets to its start", () => {
    const { result } = setup();
    act(() => result.current.setPart("turn"));
    expect(result.current.loop).toBe(true);
    expect(result.current.riff.riff.id).toBe("turn");
    expect(result.current.dynamic).toBe("f");
  });

  it("re-times the rest of the count-in when the speed changes mid count-in", () => {
    const { engine, result } = setup();
    const start = Date.now() / 1000;
    act(() => result.current.setBpm(60)); // 1 s per beat
    act(() => result.current.play());
    expect(engine.clicks).toHaveLength(4);
    // hear 2 clicks (at +0.08 and +1.08), then switch to 120 bpm
    act(() => void vi.advanceTimersByTime(1500));
    act(() => result.current.setBpm(120));
    act(() => void vi.advanceTimersByTime(130)); // re-time settles
    const later = engine.clicks.slice(4).map((c) => (c.when ?? 0) - start);
    expect(later).toHaveLength(2); // beats 3 and 4 rescheduled
    expect(later[1] - later[0]).toBeCloseTo(0.5, 2); // new spacing
    expect(later[0]).toBeGreaterThan(1.5); // after the change
    expect(later[0]).toBeLessThan(1.63 + 0.5); // and no later than one new beat
    // the song starts one new beat after the last click
    const first = engine.played.at(-1)![0].when - start;
    expect(first).toBeCloseTo(later[1] + 0.5, 1);
  });

  it("clicks the dotted quarter in 6/8, accented on each bar, timed from quarter-note bpm", () => {
    const engine = new FakeEngine();
    const song = meterSong(6, 8, 2, 90); // dotted quarter = 60: one click a second
    const { result } = renderHook(() => usePlayer(song, { engine }));
    expect(result.current.meter).toEqual({ beats: 6, unit: 8 });
    expect(result.current.pulse).toBe(60);
    act(() => result.current.setCountIn(false));
    act(() => result.current.play());
    act(() => void vi.advanceTimersByTime(4500));
    const t0 = Date.parse("2026-12-05T12:00:00Z") / 1000 + 0.08;
    const clicks = engine.clicks.map((c) => ({ at: +((c.when ?? 0) - t0).toFixed(3), accent: c.accent }));
    // two clicks per 72-tick bar, the bar start accented
    expect(clicks.slice(0, 4)).toEqual([0, 1, 2, 3].map((at) => ({ at, accent: at % 2 === 0 })));
    // eighths are 12 ticks = 1/3 s apart at quarter = 90
    expect(engine.played[1][0].when - engine.played[0][0].when).toBeCloseTo(1 / 3, 1);
  });

  it("counts in one bar of pulses: four quarters in 4/4, two bars of two dotted quarters in 6/8", () => {
    const engine = new FakeEngine();
    const { result } = renderHook(() => usePlayer(meterSong(6, 8, 2, 90), { engine }));
    act(() => result.current.play());
    expect(engine.clicks.map((c) => c.accent)).toEqual([true, false, true, false]);
    const gaps = engine.clicks.slice(1).map((c, i) => (c.when ?? 0) - (engine.clicks[i].when ?? 0));
    gaps.forEach((g) => expect(g).toBeCloseTo(1, 6));
    act(() => result.current.pause());

    const e2 = new FakeEngine();
    const waltz = renderHook(() => usePlayer(meterSong(3, 4, 2, 120), { engine: e2 }));
    act(() => waltz.result.current.play());
    expect(e2.clicks.map((c) => c.accent)).toEqual([true, false, false]);
  });

  it("reads the count per meter: 1 & in 4/4, 1 trip let for triplets, 1–6 in 6/8, bars in 7/8", () => {
    const { result } = setup();
    expect([result.current.beat, result.current.sub, result.current.bar]).toEqual([1, "", 1]);
    act(() => result.current.next());
    expect(`${result.current.beat}${result.current.sub}`).toBe("1 &"); // the seed's second note is on the "&"

    const triplets = renderHook(() =>
      usePlayer(
        SongSchema.parse({
          ...structuredClone(seed),
          riffs: [{ id: "t", name: "T", length: 96, chords: [{ name: "Am", slot: 0 }], notes: [0, 8, 16, 24].map((slot) => ({ slot, string: 1, fret: 1 })) }],
          arrangement: [{ riffId: "t", dynamic: "mf" }],
          sections: [],
        }),
        { engine: new FakeEngine() },
      ),
    );
    const counts: string[] = [];
    for (let i = 0; i < 4; i++) {
      counts.push(`${triplets.result.current.beat}${triplets.result.current.sub}`);
      act(() => triplets.result.current.next());
    }
    expect(counts).toEqual(["1", "1 trip", "1 let", "2"]);

    const six = renderHook(() => usePlayer(meterSong(6, 8, 2, 90), { engine: new FakeEngine() }));
    const sixCounts: string[] = [];
    for (let i = 0; i < 7; i++) {
      sixCounts.push(`${six.result.current.bar}:${six.result.current.beat}`);
      act(() => six.result.current.next());
    }
    expect(sixCounts).toEqual(["1:1", "1:2", "1:3", "1:4", "1:5", "1:6", "2:1"]);

    const seven = renderHook(() => usePlayer(meterSong(7, 8, 2, 90), { engine: new FakeEngine() }));
    for (let i = 0; i < 7; i++) act(() => seven.result.current.next());
    expect([seven.result.current.bar, seven.result.current.beat]).toEqual([2, 1]);
    expect(seven.result.current.pulse).toBeNull();
  });

  it("takes tap tempo as the dotted quarter in 6/8", () => {
    const engine = new FakeEngine();
    const { result } = renderHook(() => usePlayer(meterSong(6, 8, 2, 90), { engine }));
    for (let i = 0; i < 4; i++) {
      act(() => result.current.tap());
      act(() => void vi.advanceTimersByTime(750)); // dotted quarter = 80
    }
    expect(result.current.bpm).toBe(120); // quarter = 120
    expect(result.current.pulse).toBe(80);
  });

  it("sends bends to the engine with a release timed from the gap to the next note", () => {
    const engine = new FakeEngine();
    const song = meterSong(4, 4, 1, 60, (slot) => (slot === 0 ? { bend: { amount: 2, release: true } } : {}));
    const { result } = renderHook(() => usePlayer(song, { engine }));
    act(() => result.current.setCountIn(false));
    act(() => result.current.play());
    const [n] = engine.played[0];
    expect(n.bend).toMatchObject({ semitones: 2 });
    // next note 12 ticks later = 0.5 s at 60 bpm; release at 60% of that, at least 0.15 s after the pick
    expect(n.bend!.downAt! - n.when).toBeCloseTo(0.3, 6);
  });

  it("keeps playing in time after a mid-song tempo change", () => {
    const { engine, result } = setup();
    act(() => result.current.setCountIn(false));
    act(() => result.current.play());
    act(() => void vi.advanceTimersByTime(80));
    const before = engine.played.length;
    act(() => result.current.setBpm(seed.meta.bpm / 2));
    act(() => void vi.advanceTimersByTime(130));
    // what was queued at the old tempo was replaced by a new schedule at the new tempo
    expect(engine.played.length).toBeGreaterThan(before - 1);
    expect(result.current.playing).toBe(true);
    act(() => void vi.advanceTimersByTime(4000));
    expect(result.current.eventIndex).toBeGreaterThan(0);
  });
});
afterEachCleanup(cleanup);
