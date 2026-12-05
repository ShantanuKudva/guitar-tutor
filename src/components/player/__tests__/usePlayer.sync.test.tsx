import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { absSlot, buildSyncTiming, MAX_LOCAL_STRETCH, recordTime, timelineLines, type SongSync } from "@/lib/music/sync";
import { usePlayer, type PlayerOptions } from "../usePlayer";
import { FakeEngine, seed } from "./helpers";

const T0 = Date.parse("2026-12-05T12:00:00Z") / 1000;
const SLOT = 60 / seed.meta.bpm / 4;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-05T12:00:00Z"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const setup = (opts: Omit<PlayerOptions, "engine"> = {}) => {
  const engine = new FakeEngine();
  const hook = renderHook(() => usePlayer(seed, { engine, ...opts }));
  act(() => {
    hook.result.current.setNatural(false);
    hook.result.current.setCountIn(false);
  });
  return { engine, ...hook };
};

/** First-note time of every event played, relative to the start. */
const noteTimes = (engine: FakeEngine) => engine.played.map((n) => n[0].when - T0);
const clickTimes = (engine: FakeEngine) => engine.clicks.map((c) => (c.when ?? 0) - T0);

const order = timelineLines(seed);
const syncOf = (starts: number[], end?: number): SongSync => ({
  version: 1,
  createdAt: "2026-12-05T00:00:00.000Z",
  lines: starts.map((start, i) => ({ section: order[i].section, line: order[i].line, start })),
  ...(end !== undefined ? { end } : {}),
});

describe("usePlayer without a sync (regression)", () => {
  it("schedules the first 2 bars of the seed at slot × 60 / bpm / 4, clicks on every beat", () => {
    const { engine, result } = setup();
    act(() => result.current.play());
    act(() => void vi.advanceTimersByTime(Math.ceil(32 * SLOT * 1000) + 50));
    const events = result.current.parsed.study.events;
    const expectedNotes = events.filter((e) => e.slot <= 32).map((e) => 0.08 + e.slot * SLOT);
    expect(noteTimes(engine).slice(0, expectedNotes.length)).toEqual(expectedNotes.map((t) => expect.closeTo(t, 4)));
    const clicks = clickTimes(engine).filter((t) => t < 0.08 + 32 * SLOT - 1e-9);
    expect(clicks).toEqual(Array.from({ length: 8 }, (_, i) => expect.closeTo(0.08 + i * 4 * SLOT, 4)));
    expect(engine.clicks.slice(0, 8).map((c) => c.accent)).toEqual([true, false, false, false, true, false, false, false]);
  });

  it("ignores a sync when Follow recording timing is off", () => {
    const { engine, result } = setup({ initialSync: syncOf([4, 20, 26]) });
    act(() => result.current.setFollowSync(false));
    act(() => result.current.play());
    act(() => void vi.advanceTimersByTime(3000));
    const events = result.current.parsed.study.events;
    expect(noteTimes(engine).slice(0, 3)).toEqual(events.slice(0, 3).map((e) => expect.closeTo(0.08 + e.slot * SLOT, 4)));
  });
});

const LEN = order.map((l) => l.to - l.from);
/** Line starts from `first` where line i lasts LEN[i] slots × raws[i] of the song's time. */
const startsFrom = (first: number, raws: number[]) => {
  const out = [first];
  raws.forEach((f, i) => out.push(out[i] + LEN[i] * SLOT * f));
  return out;
};
const near = (xs: number[], t: number) => xs.some((x) => Math.abs(x - t) < 1e-4);
const within = (xs: number[], from: number, to: number) => xs.filter((x) => x >= from - 1e-6 && x < to - 1e-6);

describe("usePlayer with a sync", () => {
  // every line at the song's own tempo, intro tapped at 4 s
  const steady = startsFrom(4, [1, 1, 1, 1, 1, 1]);

  it("from the top, waits the lead-in, then plays at the record's tempo with clicks on every beat", () => {
    const { engine, result } = setup({ initialSync: syncOf(steady) });
    expect(result.current.synced).toBe(true);
    act(() => result.current.play());
    act(() => void vi.advanceTimersByTime(8100));
    const events = result.current.parsed.study.events;
    expect(noteTimes(engine).slice(0, 4)).toEqual(events.slice(0, 4).map((e) => expect.closeTo(4 + e.slot * SLOT, 4)));
    expect(clickTimes(engine).slice(0, 4)).toEqual([0, 1, 2, 3].map((k) => expect.closeTo(4 + k * 4 * SLOT, 4)));
  });

  it("scales the synced timing by songBpm / bpm", () => {
    const { engine, result } = setup({ initialSync: syncOf(steady) });
    act(() => result.current.setBpm(seed.meta.bpm / 2));
    act(() => result.current.play());
    act(() => void vi.advanceTimersByTime(8100));
    const ev = result.current.parsed.study.events;
    expect(noteTimes(engine)[0]).toBeCloseTo(8, 4);
    expect(noteTimes(engine)[1]).toBeCloseTo(8 + ev[1].slot * SLOT * 2, 4);
  });

  it("follows the record's overall tempo (median stretch) between and after taps", () => {
    // stretches 1.2, 1.2, 0.9 → overall 1.2; nothing after the last tap but the overall factor
    const starts = startsFrom(1, [1.2, 1.2, 0.9]);
    const { engine, result } = setup({ initialSync: syncOf(starts) });
    act(() => result.current.play());
    act(() => void vi.advanceTimersByTime(Math.ceil((starts[3] + 12 * SLOT * 1.2) * 1000)));
    const times = noteTimes(engine);
    expect(near(times, starts[1] + 2 * SLOT * 1.2)).toBe(true);
    // after the last tap (Verse line 4 from starts[3]) notes keep the overall spacing
    expect(near(times, starts[3] + 8 * SLOT * 1.2)).toBe(true);
    expect(near(times, starts[3] + 10 * SLOT * 1.2)).toBe(true);
  });

  it("a squeezed line keeps the clamped tempo, its tail is cut and the next line starts on its tap", () => {
    // Verse line 3 (pass 2, slots 0–32) gets 0.55 of its musical time; every other line 1.0 → overall 1.
    const starts = startsFrom(4, [1, 1, 1, 0.55, 1, 1]);
    const { engine, result } = setup({ initialSync: syncOf(starts) });
    act(() => result.current.play());
    act(() => void vi.advanceTimersByTime(Math.ceil(starts[4] * 1000) + 100));
    const fast = SLOT / MAX_LOCAL_STRETCH; // at most 4% faster than overall
    const line = within(noteTimes(engine), starts[3], starts[4]);
    // events every 2 slots: 0..18 fit (18.3 slots fit at the clamped tempo), 20..30 are cut
    const fits = (32 * 0.55) / (1 / MAX_LOCAL_STRETCH);
    expect(fits).toBeGreaterThan(18);
    expect(fits).toBeLessThan(20);
    expect(line).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16, 18].map((k) => expect.closeTo(starts[3] + k * fast, 4)));
    for (let i = 1; i < line.length; i++) expect(line[i] - line[i - 1]).toBeGreaterThanOrEqual(2 * fast - 1e-6);
    expect(within(clickTimes(engine), starts[3], starts[4])).toEqual([0, 4, 8, 12, 16].map((k) => expect.closeTo(starts[3] + k * fast, 4)));
    // the next line (pass 2, slot 32) lands exactly on its tap
    expect(near(noteTimes(engine), starts[4])).toBe(true);
    expect(result.current.line).toEqual({ sectionIndex: 1, lineIndex: 3 });
  });

  it("a stretched line keeps the clamped tempo, then holds in silence until the next tap", () => {
    const starts = startsFrom(4, [1, 1, 1, 1.3, 1, 1]);
    const { engine, result } = setup({ initialSync: syncOf(starts) });
    act(() => result.current.play());
    act(() => void vi.advanceTimersByTime(Math.ceil(starts[4] * 1000) + 100));
    const slow = SLOT * MAX_LOCAL_STRETCH; // at most 4% slower than overall
    const line = within(noteTimes(engine), starts[3], starts[4]);
    expect(line).toEqual(Array.from({ length: 16 }, (_, i) => expect.closeTo(starts[3] + 2 * i * slow, 4)));
    // the line is over at starts[3] + 32 slots; the rest (1.64 s) is a hold with no notes and no clicks
    const lineEnd = starts[3] + 32 * slow;
    expect(starts[4] - lineEnd).toBeCloseTo(32 * SLOT * (1.3 - MAX_LOCAL_STRETCH), 6);
    expect(within(noteTimes(engine), lineEnd - 2 * slow + 1e-3, starts[4])).toEqual([]);
    expect(within(clickTimes(engine), lineEnd - 4 * slow + 1e-3, starts[4])).toEqual([]);
    expect(near(noteTimes(engine), starts[4])).toBe(true);
    expect(near(clickTimes(engine), starts[4])).toBe(true);
  });

  it("a tempo change mid-line keeps the record position and plays on at the new tempo", () => {
    // Verse line 1 at 1.03: within 4% of the overall 1, so it plays at its own stretch
    const F = 1.03;
    const starts = startsFrom(4, [1, F, 1, 1, 1, 1]);
    const { engine, result } = setup({ initialSync: syncOf(starts) });
    act(() => result.current.play());
    act(() => void vi.advanceTimersByTime(Math.round((starts[1] + 7 * SLOT * F) * 1000))); // mid Verse line 1
    const rec0 = result.current.syncClock()!.rec;
    const n = engine.played.length;
    act(() => result.current.setBpm(seed.meta.bpm / 2));
    act(() => void vi.advanceTimersByTime(120)); // the retime debounce: still the old tempo
    const tRetime = Date.now() / 1000 - T0;
    const recAtRetime = result.current.syncClock()!.rec;
    expect(recAtRetime).toBeCloseTo(rec0 + 0.12, 3);
    expect(result.current.syncClock()!.rate).toBeCloseTo(0.5, 6);
    act(() => void vi.advanceTimersByTime(1000));
    // the record clock moved at half speed from where it was
    expect(result.current.syncClock()!.rec).toBeCloseTo(recAtRetime + 0.5, 3);
    // notes after the retime: record time of each slot, from the position at the retime, at half speed
    const f = result.current.parsed.study.events; // pass 1 is study
    const next = f.find((e) => starts[1] + e.slot * SLOT * F > recAtRetime + 1e-6)!;
    const due = tRetime + (starts[1] + next.slot * SLOT * F - recAtRetime) * 2;
    const after = noteTimes(engine).slice(n);
    expect(near(after, due)).toBe(true);
    expect(near(after, due + 2 * SLOT * F * 2)).toBe(true);
  });

  it("from the top with a shorter intro on the record, joins late at the first kept event on its record time", () => {
    // the intro (64 slots) gets half its musical time, everything else the song's tempo → overall 1:
    // the guitar skips the first 32 slots and plays the rest of the intro at tempo into the first line
    const starts = startsFrom(4, [0.5, 1, 1, 1, 1, 1]);
    const timing = buildSyncTiming(seed, syncOf(starts));
    expect(timing.skipBefore).toBeCloseTo(32, 9);
    const { engine, result } = setup({ initialSync: syncOf(starts) });
    const intro = result.current.riff.events; // pass 0
    const kept = intro.filter((e) => e.slot >= 32);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(intro.length);
    act(() => result.current.play());
    // the position jumps to the first kept event straight away
    expect(result.current.pass).toBe(0);
    expect(result.current.event.slot).toBe(kept[0].slot);
    act(() => void vi.advanceTimersByTime(Math.ceil(starts[1] * 1000) + 100));
    const times = noteTimes(engine);
    // the first note sounded is the first kept event, at its record time (after the lead-in)
    expect(times[0]).toBeCloseTo(recordTime(timing, absSlot(timing, 0, kept[0].slot)), 4);
    expect(times[0]).toBeGreaterThanOrEqual(4 - 1e-6);
    // no burst of skipped notes: exactly the kept intro events before the first line, each on its record time
    expect(within(times, 0, starts[1])).toEqual(kept.map((e) => expect.closeTo(recordTime(timing, e.slot), 4)));
    for (let i = 1; i < kept.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThan(SLOT - 1e-6);
    // clicks before the first line only on kept beats too
    expect(within(clickTimes(engine), 0, starts[1]).every((c) => c >= 4 - 1e-6)).toBe(true);
    // the first line lands on its tap
    expect(near(times, starts[1])).toBe(true);
  });
});

describe("usePlayer sync state", () => {
  it("adoptSync (Auto-sync's Accept) switches playback to the synced timing", () => {
    const { engine, result } = setup();
    expect(result.current.synced).toBe(false);
    act(() => result.current.adoptSync(syncOf([4, 20, 26])));
    expect(result.current.synced).toBe(true);
    expect(result.current.followSync).toBe(true);
    act(() => result.current.play());
    act(() => void vi.advanceTimersByTime(4100));
    expect(noteTimes(engine)[0]).toBeCloseTo(4, 4);
  });

  it("Follow recording timing off goes back to song bpm and keeps the sync", () => {
    const { result } = setup({ initialSync: syncOf([4, 20]) });
    act(() => result.current.setFollowSync(false));
    expect(result.current.synced).toBe(false);
    expect(result.current.sync).not.toBeNull();
  });

  it("clearSync removes the sync and asks the server to delete it", async () => {
    const persistSync = vi.fn(async () => {});
    const { result } = setup({ initialSync: syncOf([4, 20]), persistSync });
    act(() => result.current.clearSync());
    expect(result.current.sync).toBeNull();
    expect(result.current.synced).toBe(false);
    await act(async () => {});
    expect(persistSync).toHaveBeenCalledWith(null);
  });
});
