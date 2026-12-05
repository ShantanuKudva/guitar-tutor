import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { absSlot, buildSyncTiming, MAX_LOCAL_STRETCH, recordTime, timelineLines, type SongSync } from "@/lib/music/sync";
import { usePlayer } from "../usePlayer";
import { useVocals, type VocalsAudio } from "../useVocals";
import { FakeEngine, seed } from "./helpers";

/** An audio element whose clock runs on Date.now() (vi fake timers) at playbackRate while playing. */
class FakeAudio implements VocalsAudio {
  src: string;
  preservesPitch = false;
  volume = 1;
  paused = true;
  plays = 0;
  private base = 0;
  private since = 0;
  private rate = 1;
  constructor(src: string) {
    this.src = src;
  }
  get currentTime() {
    return this.paused ? this.base : this.base + ((Date.now() - this.since) / 1000) * this.rate;
  }
  set currentTime(t: number) {
    this.base = t;
    this.since = Date.now();
  }
  get playbackRate() {
    return this.rate;
  }
  set playbackRate(r: number) {
    this.base = this.currentTime;
    this.since = Date.now();
    this.rate = r;
  }
  play() {
    this.since = Date.now();
    this.paused = false;
    this.plays++;
    return Promise.resolve();
  }
  pause() {
    this.base = this.currentTime;
    this.paused = true;
  }
}

const order = timelineLines(seed);
// Intro (64 slots) from 4 s to 20 s and Verse line 1 (32 slots) from 20 s to 28 s: 0.25 s a slot throughout,
// so both lines play at the record's overall tempo (nothing clamped, cut or skipped).
const sync: SongSync = {
  version: 1,
  createdAt: "2026-12-05T00:00:00.000Z",
  lines: [4, 20, 28].map((start, i) => ({ section: order[i].section, line: order[i].line, start })),
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-05T12:00:00Z"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const setup = (withSync: SongSync | null = sync) => {
  const engine = new FakeEngine();
  let audio: FakeAudio | null = null;
  const createAudio = (src: string) => (audio = new FakeAudio(src));
  const hook = renderHook(() => {
    const p = usePlayer(seed, { engine, initialSync: withSync });
    const v = useVocals(p, { info: { vocals: true }, createAudio });
    return { p, v };
  });
  act(() => hook.result.current.p.setNatural(false));
  return { engine, audio: () => audio!, ...hook };
};

describe("useVocals", () => {
  it("is only available with a sync and vocals", () => {
    const { result } = setup(null);
    expect(result.current.v.available).toBe(false);
    const withSync = setup();
    expect(withSync.result.current.v.available).toBe(true);
    expect(withSync.audio().preservesPitch).toBe(true);
  });

  it("maps the player position to recording time and re-anchors on seek", () => {
    const { result, audio } = setup();
    expect(audio().currentTime).toBeCloseTo(4, 6); // first note of the intro
    act(() => result.current.p.next());
    const slot = result.current.p.event.slot;
    expect(audio().currentTime).toBeCloseTo(4 + slot * 0.25, 6);
    act(() => result.current.p.seekLine(seed.sections[1].lines[0]));
    expect(audio().currentTime).toBeCloseTo(20, 6);
    expect(audio().paused).toBe(true);
  });

  it("starts with the record from the top and stays in step", () => {
    const { result, audio } = setup();
    act(() => result.current.p.play());
    expect(audio().paused).toBe(false);
    expect(audio().currentTime).toBeCloseTo(0, 2);
    act(() => void vi.advanceTimersByTime(6000));
    const clock = result.current.p.syncClock()!;
    expect(Math.abs(audio().currentTime - clock.rec)).toBeLessThan(0.08);
    act(() => result.current.p.pause());
    expect(audio().paused).toBe(true);
  });

  it("follows the tempo with playbackRate", () => {
    const { result, audio } = setup();
    act(() => result.current.p.play());
    act(() => result.current.p.setBpm(seed.meta.bpm / 2));
    act(() => void vi.advanceTimersByTime(400));
    expect(audio().playbackRate).toBeCloseTo(0.5, 2);
    act(() => void vi.advanceTimersByTime(3000));
    expect(Math.abs(audio().currentTime - result.current.p.syncClock()!.rec)).toBeLessThan(0.08);
  });

  it("doesn't start during the count-in, then starts with the song", () => {
    const { result, audio } = setup();
    act(() => result.current.p.seekLine(seed.sections[1].lines[0]));
    act(() => result.current.p.play()); // mid-song: count-in of 4 beats at 76 bpm
    expect(result.current.p.countBeat).not.toBeNull();
    act(() => void vi.advanceTimersByTime(1500));
    expect(audio().paused).toBe(true);
    expect(audio().currentTime).toBeCloseTo(20, 6);
    act(() => void vi.advanceTimersByTime(2200)); // count-in over (3.24 s)
    expect(audio().paused).toBe(false);
    expect(Math.abs(audio().currentTime - result.current.p.syncClock()!.rec)).toBeLessThan(0.08);
  });

  it("the Vocals switch and Follow recording timing off pause them; Sound doesn't", () => {
    const { result, audio } = setup();
    act(() => result.current.p.play());
    act(() => result.current.p.setSound("off"));
    act(() => void vi.advanceTimersByTime(300));
    expect(audio().paused).toBe(false);
    act(() => result.current.v.setOn(false));
    expect(audio().paused).toBe(true);
    act(() => result.current.v.setOn(true));
    expect(audio().paused).toBe(false);
    act(() => result.current.p.setFollowSync(false));
    expect(audio().paused).toBe(true);
  });

  it("shares the guitar's clock: record time at every note, through a cut and a hold", () => {
    // Verse line 1 squeezed (0.55: tail cut), Verse line 2 stretched (1.3: hold), the rest at song tempo
    const SLOT = 60 / seed.meta.bpm / 4;
    const len = order.map((l) => l.to - l.from);
    const raws = [1, 0.55, 1.3, 1, 1];
    const starts = [2];
    raws.forEach((f, i) => starts.push(starts[i] + len[i] * SLOT * f));
    const odd: SongSync = { ...sync, lines: starts.map((start, i) => ({ section: order[i].section, line: order[i].line, start })) };
    const timing = buildSyncTiming(seed, odd);
    const { result, audio } = setup(odd);
    const t0 = Date.now() / 1000;
    act(() => result.current.p.play());
    let checked = 0;
    while (Date.now() / 1000 - t0 < starts[3] + 0.5) {
      act(() => void vi.advanceTimersByTime(50));
      const p = result.current.p;
      const clock = p.syncClock()!;
      // the event on screen is the last one the guitar sounded: its record time is at or just behind the clock
      const ev = p.riff.events[p.eventIndex];
      const behind = clock.rec - recordTime(timing, absSlot(timing, p.pass, ev.slot));
      if (clock.rec < starts[0]) continue; // the lead-in: the first note is still ahead
      expect(behind).toBeGreaterThanOrEqual(-1e-6);
      // a note gap, or at most the stretched line's last note (slot 61, 29 slots in) to the next tap
      expect(behind).toBeLessThan(32 * SLOT * 1.3 - 29 * SLOT * MAX_LOCAL_STRETCH + 0.06);
      if (behind < 0.05) checked++;
      expect(clock.rec).toBeCloseTo(Date.now() / 1000 - t0, 3); // at song tempo the record clock is wall time
      expect(Math.abs(audio().currentTime - clock.rec)).toBeLessThan(0.08);
    }
    expect(checked).toBeGreaterThan(3);
  });

  it("sets the volume", () => {
    const { result, audio } = setup();
    act(() => result.current.v.setVolume(0.3));
    expect(audio().volume).toBeCloseTo(0.3, 6);
  });
});
