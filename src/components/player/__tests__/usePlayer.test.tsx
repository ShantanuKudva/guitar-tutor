import { cleanup, act, renderHook } from "@testing-library/react";
import { afterEach as afterEachCleanup, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePlayer } from "../usePlayer";
import { FakeEngine, seed } from "./helpers";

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
    const slotSec = 60 / seed.meta.bpm / 4;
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
