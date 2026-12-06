"use client";

/*
 * Player state and scheduler for the Play view (port of the transport in catalogue/pages/play.html).
 * Notes are scheduled on the audio clock one event ahead; the screen follows with setTimeout.
 * The scheduler only reads refs, so tempo/sound/loop changes apply from the next scheduled event.
 *
 * Time is in ticks (24 per quarter note): one tick lasts 60 / bpm / 24 seconds, where bpm counts quarter
 * notes in every meter. The metronome clicks each pulse of the riff's meter (the dotted quarter in 6/8,
 * 9/8 and 12/8), accented on bar starts, and the count-in is one bar of pulses (two when a bar has fewer
 * than three).
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Dynamic, Line, Song } from "@/lib/song/schema";
import type { ParsedRiff, TabEvent, TabNote } from "@/lib/music/tab";
import { parseSongRiffs, lineAt, type LineRef } from "@/lib/music/timeline";
import { fitWindow, toPhysical, NECK_FRETS, type FretWindow } from "@/lib/music/window";
import { dynamicGain } from "@/lib/music/dynamics";
import {
  clickTicks,
  countAt,
  isCompound,
  pulseBpm,
  pulseTicks,
  pulsesPerBar,
  quarterBpm,
  secondsPerTick,
  type TimeSignature,
} from "@/lib/music/meter";
import { tuningToOpenMidi } from "@/lib/music/notes";
import { AudioEngine, planEvent, type PlayerEngine, type SoundStatus } from "@/lib/audio/engine";

/** "song" follows the arrangement and lyrics; otherwise a riff id played on its own. */
export type Part = "song" | (string & {});
export type SoundMode = "both" | "notes" | "click" | "off";

export const BPM_MIN = 15;
export const BPM_MAX = 140;
export const SPEEDS = [0.25, 0.5, 0.75, 1] as const;
const TAP_WINDOW_MS = 2500;
const EMPTY_EVENT: TabEvent = { slot: 0, notes: [] };

export type PlayerOptions = {
  engine?: PlayerEngine;
};

export type PlayerState = {
  song: Song;
  parsed: Record<string, ParsedRiff>;
  capo: number;
  /** Open-string MIDI, high e first, from meta.tuning. */
  openMidi: number[];
  part: Part;
  setPart(part: Part): void;
  pass: number;
  eventIndex: number;
  riff: ParsedRiff;
  event: TabEvent;
  prevEvent: TabEvent | null;
  /** The note reached by a slide in the current event, if any. */
  slide: TabNote | null;
  chord: string;
  nextChord: string;
  dynamic: Dynamic;
  line: LineRef | null;
  /** Bar inside the current riff, counted in the riff's meter. */
  bar: number;
  /** Count inside the bar: quarter beats in 4/4, eighths in 6/8 and 7/8 (see countAt). */
  beat: number;
  /** "", " e", " &", " a", " trip", " let" */
  sub: string;
  /** The current riff's meter. */
  meter: TimeSignature;
  /** In compound meters, the dotted-quarter pulse tempo for the current bpm (bpm × 2/3 in x/8); otherwise null. */
  pulse: number | null;
  /** TAB-fret window the board covers, and the same in REAL frets. */
  window: FretWindow;
  physWindow: FretWindow;
  windowMovedByHand: boolean;
  /** Move the board's window so it starts near this REAL fret (neck strip click). */
  moveWindow(physFret: number): void;
  playing: boolean;
  /** Waiting for the guitar samples before starting. */
  waiting: boolean;
  play(): void;
  pause(): void;
  toggle(): void;
  next(): void;
  prev(): void;
  /** Jump to the first event at or after a slot of the current riff. */
  seekSlot(slot: number): void;
  seekLine(line: Line): void;
  bpm: number;
  songBpm: number;
  bpmMax: number;
  setBpm(bpm: number): void;
  tap(): void;
  tapCount: number;
  tapPulse: boolean;
  sound: SoundMode;
  setSound(s: SoundMode): void;
  natural: boolean;
  setNatural(v: boolean): void;
  countIn: boolean;
  setCountIn(v: boolean): void;
  loop: boolean;
  setLoop(v: boolean): void;
  /** null = no count-in showing; 0 = overlay up, nothing counted yet; 1–N = pulse of the count-in. */
  countBeat: number | null;
  soundStatus: SoundStatus;
};

const clampBpm = (v: number, max: number) => Math.max(BPM_MIN, Math.min(max, Math.round(v)));
const noopSubscribe = () => () => {};
export function riffDynamic(song: Song, riffId: string): Dynamic {
  return song.arrangement.find((a) => a.riffId === riffId)?.dynamic ?? "mf";
}

export function usePlayer(song: Song, options: PlayerOptions = {}): PlayerState {
  const parsed = useMemo(() => parseSongRiffs(song), [song]);
  const capo = song.meta.capo;
  const openMidi = useMemo(() => tuningToOpenMidi(song.meta.tuning), [song.meta.tuning]);
  const songBpm = song.meta.bpm;
  const bpmMax = Math.max(BPM_MAX, songBpm);

  const [engine] = useState<PlayerEngine | null>(
    () => options.engine ?? (typeof window === "undefined" ? null : new AudioEngine()),
  );
  const soundStatus = useSyncExternalStore(
    engine ? engine.subscribe.bind(engine) : noopSubscribe,
    () => engine?.status ?? "idle",
    () => "idle" as SoundStatus,
  );

  const [part, setPartState] = useState<Part>("song");
  const [pos, setPosState] = useState({ pass: 0, idx: 0 });
  const [winStart, setWinStart] = useState(1);
  const [manualStart, setManualStart] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [bpm, setBpmState] = useState(songBpm);
  const [sound, setSoundState] = useState<SoundMode>("both");
  const [natural, setNaturalState] = useState(true);
  const [countIn, setCountInState] = useState(true);
  const [loop, setLoopState] = useState(false);
  const [countBeat, setCountBeat] = useState<number | null>(null);
  const [tapCount, setTapCount] = useState(0);
  const [tapPulse, setTapPulse] = useState(false);

  // Everything the scheduler reads lives in refs.
  const r = useRef({
    song,
    parsed,
    capo,
    openMidi,
    part: "song" as Part,
    pos: { pass: 0, idx: 0 },
    winStart: 1,
    bpm: songBpm,
    sound: "both" as SoundMode,
    natural: true,
    countIn: true,
    loop: false,
    playing: false,
    waiting: false,
    nextAt: 0,
    countStart: 0,
    countEnd: 0,
    /** Clicks in the current count-in. */
    countN: 4,
    /** Seconds per count-in click at the tempo it started with. */
    countPulse: 0.5,
    retimeTimer: null as ReturnType<typeof setTimeout> | null,
    retimeFrom: null as number | null,
    timers: [] as ReturnType<typeof setTimeout>[],
    taps: [] as number[],
    tapTimer: undefined as ReturnType<typeof setTimeout> | undefined,
  });

  useEffect(() => {
    Object.assign(r.current, { song, parsed, capo, openMidi });
  }, [song, parsed, capo, openMidi]);

  // ---- helpers that only read refs ----
  const riffOf = useCallback((pass: number): ParsedRiff | undefined => {
    const s = r.current;
    if (s.part !== "song") return s.parsed[s.part];
    const entry = s.song.arrangement[pass];
    return entry ? s.parsed[entry.riffId] : undefined;
  }, []);
  const passCount = () => (r.current.part === "song" ? r.current.song.arrangement.length : 1);
  const dynOf = (pass: number): Dynamic => {
    const s = r.current;
    return s.part === "song" ? (s.song.arrangement[pass]?.dynamic ?? "mf") : riffDynamic(s.song, s.part);
  };
  const tickSec = () => secondsPerTick(r.current.bpm);
  const later = (fn: () => void, sec: number) => {
    r.current.timers.push(setTimeout(fn, Math.max(0, sec * 1000)));
  };

  const setPos = useCallback(
    (pass: number, idx: number) => {
      const s = r.current;
      s.pos = { pass, idx };
      const riff = riffOf(pass);
      if (riff) s.winStart = fitWindow(riff, riff.events[idx]?.notes ?? null, s.winStart).start;
      setPosState({ pass, idx });
      setWinStart(s.winStart);
      setManualStart(null);
    },
    [riffOf],
  );

  const soundEvent = (ev: TabEvent | undefined, at: number, pass: number) => {
    const s = r.current;
    if (!engine || !ev || (s.sound !== "both" && s.sound !== "notes")) return;
    const riff = riffOf(pass);
    const idx = riff ? riff.events.indexOf(ev) : -1;
    const nextSlot = riff && idx >= 0 ? (riff.events[idx + 1]?.slot ?? riff.total) : ev.slot + 24;
    engine.play(
      planEvent(ev.notes, at, {
        slot: ev.slot,
        meter: riff?.meter,
        dir: ev.dir,
        secPerTick: tickSec(),
        span: Math.max(1, nextSlot - ev.slot),
        capo: s.capo,
        dynGain: dynamicGain(dynOf(pass)),
        natural: s.natural,
        open: s.openMidi,
      }),
    );
  };

  // metronome clicks for every pulse in ticks [from, to) of `riff`; `at` is the audio time of `from`
  const clicksBetween = (riff: ParsedRiff, from: number, to: number, at: number) => {
    const s = r.current;
    if (!engine || (s.sound !== "both" && s.sound !== "click")) return;
    for (const c of clickTicks(from, to, riff.meter)) engine.click(c.accent, at + (c.tick - from) * tickSec());
  };

  const stop = () => {
    const s = r.current;
    const was = s.playing;
    s.playing = false;
    s.waiting = false;
    s.timers.forEach(clearTimeout);
    s.timers = [];
    if (was) engine?.stopAll();
    setCountBeat(null);
    setPlaying(false);
    setWaiting(false);
  };

  const scheduleNext = () => {
    const s = r.current;
    if (!engine) return;
    const { pass, idx } = s.pos;
    const riff = riffOf(pass);
    const ev = riff?.events[idx];
    if (!riff || !ev) return stop();
    let nPass = pass;
    let nIdx = idx + 1;
    let ticks: number;
    if (nIdx >= riff.events.length) {
      nIdx = 0;
      nPass = pass + 1;
      clicksBetween(riff, ev.slot, riff.total, s.nextAt);
      if (nPass >= passCount()) {
        if (!s.loop) {
          later(stop, s.nextAt - engine.now() + (riff.total - ev.slot) * tickSec());
          return;
        }
        nPass = 0;
      }
      const nr = riffOf(nPass);
      const first = nr?.events[0];
      if (!nr || !first) return stop();
      clicksBetween(nr, 0, first.slot, s.nextAt + (riff.total - ev.slot) * tickSec());
      ticks = riff.total - ev.slot + first.slot;
    } else {
      ticks = riff.events[nIdx].slot - ev.slot;
      clicksBetween(riff, ev.slot, riff.events[nIdx].slot, s.nextAt);
    }
    // never schedule into the past (e.g. right after a tempo change), or notes bunch up and fire at once
    const at = Math.max(s.nextAt + ticks * tickSec(), engine.now() + 0.02);
    soundEvent(riffOf(nPass)?.events[nIdx], at, nPass);
    later(() => {
      if (!s.playing) return;
      setPos(nPass, nIdx);
      s.nextAt = at;
      scheduleNext();
    }, at - engine.now());
  };

  const startNow = () => {
    const s = r.current;
    if (!engine) return;
    const riff = riffOf(s.pos.pass);
    if (!riff?.events.length) return;
    s.playing = true;
    setPlaying(true);
    const now = engine.now();
    const n = pulsesPerBar(riff.meter);
    s.countN = n < 3 ? n * 2 : n;
    startAt(now + 0.08, s.countIn ? 0 : s.countN);
  };

  /**
   * Count in from pulse `fromBeat` (0 to countN − 1; countN = no count-in), first click at audio time `first`,
   * then start the current event on the next pulse. Used by play and when the tempo changes during the
   * count-in. The pulse is the riff meter's click (the dotted quarter in compound meters).
   */
  const startAt = (first: number, fromBeat: number) => {
    const s = r.current;
    if (!engine) return;
    const riff = riffOf(s.pos.pass);
    if (!riff) return;
    const beat = pulseTicks(riff.meter) * tickSec();
    const n = s.countN;
    const perBar = pulsesPerBar(riff.meter);
    const now = engine.now();
    let t0 = first;
    if (fromBeat < n) {
      if (fromBeat === 0) setCountBeat(0);
      for (let i = fromBeat; i < n; i++) {
        const at = first + (i - fromBeat) * beat;
        if (s.sound !== "off") engine.click(i % perBar === 0, at);
        later(() => s.playing && setCountBeat(i + 1), at - now);
      }
      t0 = first + (n - fromBeat) * beat;
      s.countPulse = beat;
      s.countStart = first - fromBeat * beat;
      s.countEnd = t0;
      later(() => setCountBeat(null), t0 - now);
    } else {
      s.countEnd = 0;
    }
    s.nextAt = t0;
    soundEvent(riff.events[s.pos.idx], t0, s.pos.pass);
    later(() => {
      if (s.playing) scheduleNext();
    }, t0 - now);
  };

  /** Tempo changed while playing: drop what's queued at the old tempo and carry on at the new one. */
  const retime = (oldBpm: number) => {
    const s = r.current;
    if (!engine || !s.playing || oldBpm === s.bpm) return;
    // a slider drag fires many changes; re-time once it settles, from the tempo playback was really using
    if (s.retimeTimer) clearTimeout(s.retimeTimer);
    if (s.retimeFrom === null) s.retimeFrom = oldBpm;
    s.retimeTimer = setTimeout(() => {
      const from = s.retimeFrom ?? oldBpm;
      s.retimeFrom = null;
      s.retimeTimer = null;
      retimeNow(from);
    }, 120);
  };

  const retimeNow = (oldBpm: number) => {
    const s = r.current;
    if (!engine || !s.playing || oldBpm === s.bpm) return;
    s.timers.forEach(clearTimeout);
    s.timers = [];
    engine.cancelFuture?.();
    const now = engine.now();
    if (now < s.countEnd) {
      // in the count-in: keep the beats already heard, play the rest at the new tempo
      const oldBeat = s.countPulse;
      const heard = Math.min(s.countN, Math.max(0, Math.floor((now - s.countStart) / oldBeat) + 1));
      const nextOld = s.countStart + heard * oldBeat;
      const gap = Math.max(0.03, (nextOld - now) * (oldBpm / s.bpm));
      startAt(now + gap, heard);
      return;
    }
    // mid-song: stretch the time since the last note to the new tempo, then schedule the next note
    const elapsed = Math.max(0, now - s.nextAt);
    s.nextAt = now - elapsed * (oldBpm / s.bpm);
    scheduleNext();
  };

  const play = () => {
    const s = r.current;
    if (!engine || s.playing || s.waiting) return;
    engine.resume();
    if (engine.status === "idle") void engine.load();
    if (engine.status === "loading") {
      s.waiting = true;
      setWaiting(true);
      void engine.load().then(() => {
        if (!s.waiting) return;
        s.waiting = false;
        setWaiting(false);
        startNow();
      });
      return;
    }
    startNow();
  };

  const toggle = () => (r.current.playing || r.current.waiting ? stop() : play());

  const next = () => {
    stop();
    const { pass, idx } = r.current.pos;
    const riff = riffOf(pass);
    if (!riff) return;
    let nPass = pass;
    let nIdx = idx;
    if (idx < riff.events.length - 1) nIdx++;
    else if (pass < passCount() - 1) {
      nPass++;
      nIdx = 0;
    }
    setPos(nPass, nIdx);
    if (engine) {
      engine.resume();
      if (engine.status === "idle") void engine.load();
      soundEvent(riffOf(nPass)?.events[nIdx], engine.now(), nPass);
    }
  };

  const prev = () => {
    stop();
    const { pass, idx } = r.current.pos;
    if (idx > 0) setPos(pass, idx - 1);
    else if (pass > 0) setPos(pass - 1, Math.max(0, (riffOf(pass - 1)?.events.length ?? 1) - 1));
  };

  const seekSlot = (slot: number) => {
    stop();
    const { pass } = r.current.pos;
    const events = riffOf(pass)?.events ?? [];
    const i = events.findIndex((e) => e.slot >= slot);
    setPos(pass, i < 0 ? Math.max(0, events.length - 1) : i);
  };

  const seekLine = (line: Line) => {
    if (r.current.part !== "song") return;
    stop();
    const events = r.current.parsed[line.riffId]?.events ?? [];
    setPos(line.pass, Math.max(0, events.findIndex((e) => e.slot >= line.fromSlot)));
  };

  const setLoop = (v: boolean) => {
    r.current.loop = v;
    setLoopState(v);
  };

  const setPart = (p: Part) => {
    stop();
    r.current.part = p;
    r.current.winStart = 1;
    setPartState(p);
    setLoop(p !== "song");
    setPos(0, 0);
  };

  const setBpm = (v: number) => {
    if (!Number.isFinite(v)) return;
    const b = clampBpm(v, bpmMax);
    const old = r.current.bpm;
    r.current.bpm = b;
    setBpmState(b);
    retime(old);
  };

  const tap = () => {
    const s = r.current;
    const now = performance.now();
    s.taps = s.taps.filter((t) => now - t < TAP_WINDOW_MS);
    s.taps.push(now);
    if (engine) {
      engine.resume();
      if (s.sound !== "off") engine.click(s.taps.length === 1);
    }
    setTapPulse(true);
    setTimeout(() => setTapPulse(false), 90);
    if (s.taps.length >= 2) {
      // taps follow the metronome's pulse: in compound meters that is the dotted quarter
      const tapped = 60000 / ((s.taps[s.taps.length - 1] - s.taps[0]) / (s.taps.length - 1));
      const meter = riffOf(s.pos.pass)?.meter;
      setBpm(meter && isCompound(meter) ? quarterBpm(tapped, meter) : tapped);
    }
    setTapCount(s.taps.length);
    clearTimeout(s.tapTimer);
    s.tapTimer = setTimeout(() => setTapCount(0), TAP_WINDOW_MS);
  };

  const setSound = (v: SoundMode) => {
    r.current.sound = v;
    setSoundState(v);
  };
  const setNatural = (v: boolean) => {
    r.current.natural = v;
    setNaturalState(v);
  };
  const setCountIn = (v: boolean) => {
    r.current.countIn = v;
    setCountInState(v);
  };

  // Warm the samples up shortly after mount so the first Play is instant.
  useEffect(() => {
    if (!engine || engine.status !== "idle") return;
    const t = setTimeout(() => void engine.load(), 400);
    return () => clearTimeout(t);
  }, [engine]);

  // Stop timers and sound on unmount.
  useEffect(() => {
    const s = r.current;
    return () => {
      s.playing = false;
      s.waiting = false;
      s.timers.forEach(clearTimeout);
      clearTimeout(s.tapTimer);
      engine?.stopAll();
    };
  }, [engine]);

  // ---- derived view state ----
  const riff = (part === "song" ? parsed[song.arrangement[pos.pass]?.riffId] : parsed[part]) ?? Object.values(parsed)[0];
  const event = riff.events[pos.idx] ?? riff.events[0] ?? EMPTY_EVENT;
  const prevEvent = riff.events[pos.idx - 1] ?? null;
  const slide = event.notes.find((n) => n.slide) ?? null;
  const chord = riff.chordAtSlot(event.slot);
  const nextSeg = riff.riff.chords.find((c) => c.slot > event.slot);
  const nextChord = nextSeg
    ? nextSeg.name
    : part === "song" && pos.pass < song.arrangement.length - 1
      ? (parsed[song.arrangement[pos.pass + 1].riffId]?.riff.chords[0]?.name ?? chord)
      : (riff.riff.chords[0]?.name ?? chord);
  const dynamic: Dynamic = part === "song" ? (song.arrangement[pos.pass]?.dynamic ?? "mf") : riffDynamic(song, part);
  const line = part === "song" ? lineAt(song, pos.pass, event.slot) : null;
  const { bar, beat, sub } = countAt(event.slot, riff.meter);
  const pulse = isCompound(riff.meter) ? Math.round(pulseBpm(bpm, riff.meter)) : null;
  const auto = fitWindow(riff, event.notes, winStart);
  const win: FretWindow = manualStart != null ? { start: manualStart, frets: auto.frets } : auto;

  const moveWindow = (physFret: number) => {
    stop();
    setManualStart(Math.max(1, Math.min(NECK_FRETS - win.frets + 1, physFret - capo - 1)));
  };

  return {
    song,
    parsed,
    capo,
    openMidi,
    part,
    setPart,
    pass: pos.pass,
    eventIndex: pos.idx,
    riff,
    event,
    prevEvent,
    slide,
    chord,
    nextChord,
    dynamic,
    line,
    bar,
    beat,
    sub,
    meter: riff.meter,
    pulse,
    window: win,
    physWindow: toPhysical(win, capo),
    windowMovedByHand: manualStart != null,
    moveWindow,
    playing,
    waiting,
    play,
    pause: stop,
    toggle,
    next,
    prev,
    seekSlot,
    seekLine,
    bpm,
    songBpm,
    bpmMax,
    setBpm,
    tap,
    tapCount,
    tapPulse,
    sound,
    setSound,
    natural,
    setNatural,
    countIn,
    setCountIn,
    loop,
    setLoop,
    countBeat,
    soundStatus,
  };
}
