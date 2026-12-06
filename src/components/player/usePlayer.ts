"use client";

/*
 * Player state and scheduler for the Play view (port of the transport in catalogue/pages/play.html).
 * Notes are scheduled on the audio clock one event ahead; the screen follows with setTimeout.
 * The scheduler only reads refs, so tempo/sound/loop changes apply from the next scheduled event.
 * Sync to recording (src/lib/music/sync.ts) runs in its own scheduler, scheduleNextAlt(), taken only
 * when a sync exists and "Follow recording timing" is on. Otherwise scheduleNext() is the plain slot maths.
 * The synced scheduler places every event absolutely: at = origin + recordTime × songBpm / bpm, where
 * origin is the audio time of record time 0. Events past their segment's end are cut; holds fall out.
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Dynamic, Line, Song } from "@/lib/song/schema";
import type { ParsedRiff, TabEvent, TabNote } from "@/lib/music/tab";
import { parseSongRiffs, lineAt, type LineRef } from "@/lib/music/timeline";
import { fitWindow, toPhysical, NECK_FRETS, type FretWindow } from "@/lib/music/window";
import { dynamicGain } from "@/lib/music/dynamics";
import { tuningToOpenMidi } from "@/lib/music/notes";
import { AudioEngine, planEvent, type PlayerEngine, type SoundStatus } from "@/lib/audio/engine";
import { absSlot, buildSyncTiming, recordTime, segmentEnd, type SongSync, type SyncTiming } from "@/lib/music/sync";
import { errorMessage } from "@/lib/http";

/** "song" follows the arrangement and lyrics; otherwise a riff id played on its own. */
export type Part = "song" | (string & {});
export type SoundMode = "both" | "notes" | "click" | "off";

export const BPM_MIN = 15;
export const BPM_MAX = 140;
export const SPEEDS = [0.25, 0.5, 0.75, 1] as const;
const TAP_WINDOW_MS = 2500;
const EMPTY_EVENT: TabEvent = { slot: 0, notes: [] };

export type SyncClock = { rec: number; rate: number; playing: boolean; countIn: boolean };

export type PlayerOptions = {
  engine?: PlayerEngine;
  /** sync.json as loaded on the server, if any. */
  initialSync?: SongSync | null;
  /** Saves (or, with null, removes) the sync. Without it, a sync lives only in memory. */
  persistSync?: (sync: SongSync | null) => Promise<void>;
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
  bar: number;
  beat: number;
  /** "", " e", " &", " a" */
  sub: string;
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
  /** null = no count-in showing; 0 = overlay up, nothing counted yet; 1–4 = beat. */
  countBeat: number | null;
  soundStatus: SoundStatus;

  /** Line start times against the recording, or null. */
  sync: SongSync | null;
  /** Use the synced timing in whole-song playback (on by default once synced). */
  followSync: boolean;
  setFollowSync(v: boolean): void;
  /** True when whole-song playback follows a sync right now. */
  synced: boolean;
  syncSaving: boolean;
  syncError: string | null;
  /** Use a sync that was just saved elsewhere (Auto-sync's Accept). Turns Follow recording timing on. */
  adoptSync(sync: SongSync): void;
  /**
   * Where the player is on the recording's timeline, for audio that follows it (the vocals). Null unless
   * following a sync. `rec` is seconds into the recording now; `rate` is how fast it moves (bpm / songBpm);
   * `countIn` is true while the count-in clicks run (the song hasn't started yet).
   */
  syncClock(): SyncClock | null;
  clearSync(): void;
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
  const [sync, setSyncState] = useState<SongSync | null>(options.initialSync ?? null);
  const [followSync, setFollowSyncState] = useState(true);
  const [syncSaving, setSyncSaving] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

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
    retimeTimer: null as ReturnType<typeof setTimeout> | null,
    retimeFrom: null as number | null,
    timers: [] as ReturnType<typeof setTimeout>[],
    taps: [] as number[],
    tapTimer: undefined as ReturnType<typeof setTimeout> | undefined,
    /** Synced time curve while following a sync, else null. */
    timing: (options.initialSync ? buildSyncTiming(song, options.initialSync) : null) as SyncTiming | null,
    sync: (options.initialSync ?? null) as SongSync | null,
    followSync: true,
    /** Synced only: true while the lead-in before the first note is running. */
    leadIn: false,
    /** Synced only: the audio time of record time 0, at the tempo factor `scale` (songBpm / bpm). */
    origin: 0,
    scale: 1,
    persistSync: options.persistSync,
  });

  useEffect(() => {
    Object.assign(r.current, { song, parsed, capo, openMidi });
  }, [song, parsed, capo, openMidi]);

  useEffect(() => {
    const s = r.current;
    s.persistSync = options.persistSync;
    s.timing = s.sync && s.followSync ? buildSyncTiming(song, s.sync) : null;
  }, [song, options.persistSync]);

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
  const slotSec = () => 60 / r.current.bpm / 4;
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
    engine.play(
      planEvent(ev.notes, at, {
        slot: ev.slot,
        capo: s.capo,
        dynGain: dynamicGain(dynOf(pass)),
        natural: s.natural,
        open: s.openMidi,
      }),
    );
  };

  // metronome clicks for every beat in [fromSlot, toSlot); `at` is the audio time of fromSlot
  const clicksBetween = (fromSlot: number, toSlot: number, at: number) => {
    const s = r.current;
    if (!engine || (s.sound !== "both" && s.sound !== "click")) return;
    for (let k = Math.ceil(fromSlot / 4) * 4; k < toSlot; k += 4) engine.click(k % 16 === 0, at + (k - fromSlot) * slotSec());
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
    if (syncedNow()) return scheduleNextAlt(); // following a sync
    const s = r.current;
    if (!engine) return;
    const { pass, idx } = s.pos;
    const riff = riffOf(pass);
    const ev = riff?.events[idx];
    if (!riff || !ev) return stop();
    let nPass = pass;
    let nIdx = idx + 1;
    let slots: number;
    if (nIdx >= riff.events.length) {
      nIdx = 0;
      nPass = pass + 1;
      clicksBetween(ev.slot, riff.total, s.nextAt);
      if (nPass >= passCount()) {
        if (!s.loop) {
          later(stop, s.nextAt - engine.now() + (riff.total - ev.slot) * slotSec());
          return;
        }
        nPass = 0;
      }
      const nr = riffOf(nPass);
      const first = nr?.events[0];
      if (!nr || !first) return stop();
      clicksBetween(0, first.slot, s.nextAt + (riff.total - ev.slot) * slotSec());
      slots = riff.total - ev.slot + first.slot;
    } else {
      slots = riff.events[nIdx].slot - ev.slot;
      clicksBetween(ev.slot, riff.events[nIdx].slot, s.nextAt);
    }
    // never schedule into the past (e.g. right after a tempo change), or notes bunch up and fire at once
    const at = Math.max(s.nextAt + slots * slotSec(), engine.now() + 0.02);
    soundEvent(riffOf(nPass)?.events[nIdx], at, nPass);
    later(() => {
      if (!s.playing) return;
      setPos(nPass, nIdx);
      s.nextAt = at;
      scheduleNext();
    }, at - engine.now());
  };

  // ---- sync to recording: everything below runs only while following a sync ----

  /** Following a sync: whole-song mode, a sync, and "Follow recording timing" on (timing is set only then). */
  const syncedNow = () => r.current.part === "song" && !!r.current.timing;

  /** Record time (song tempo) of `slot` in `pass`. */
  const recAt = (t: SyncTiming, pass: number, slot: number) => recordTime(t, absSlot(t, pass, slot));

  /** Record time of the current position, kept inside its segment (a cut event sits just before the end). */
  const posRec = () => {
    const s = r.current;
    const t = s.timing!;
    const ev = riffOf(s.pos.pass)?.events[s.pos.idx];
    const abs = absSlot(t, s.pos.pass, ev?.slot ?? 0);
    return Math.min(recordTime(t, abs), segmentEnd(t, abs) - 1e-3);
  };

  /** Synced only: pin the clock so the current position plays at audio time `t0`. */
  const setOrigin = (t0: number) => {
    const s = r.current;
    s.scale = s.song.meta.bpm / s.bpm;
    s.origin = t0 - posRec() * s.scale;
  };

  /** Clicks every 4 slots of [fromSlot, toSlot) on `pass`, at their record time; cut beats are skipped. */
  const clicksAlt = (pass: number, fromSlot: number, toSlot: number, origin: number) => {
    const s = r.current;
    const t = s.timing;
    if (!engine || !t || (s.sound !== "both" && s.sound !== "click")) return;
    for (let k = Math.ceil(fromSlot / 4) * 4; k < toSlot; k += 4) {
      const abs = absSlot(t, pass, k);
      const rec = recordTime(t, abs);
      if (abs < t.skipBefore - 1e-9 || rec >= segmentEnd(t, abs) - 1e-9) continue;
      engine.click(k % 16 === 0, origin + rec * s.scale);
    }
  };

  /**
   * scheduleNext() for a synced song. Walks to the next event that isn't cut (its record time is before its
   * segment's end) and schedules it at origin + recordTime × scale. A line the record plays longer than the
   * clamped tempo allows ends early and the next line's first event waits for its anchor (the hold).
   */
  const scheduleNextAlt = () => {
    const s = r.current;
    const t = s.timing;
    if (!engine || !t) return;
    let { pass, idx } = s.pos;
    let riff = riffOf(pass);
    let ev = riff?.events[idx];
    if (!riff || !ev) return stop();
    let origin = s.origin;
    const lastAbs = absSlot(t, pass, ev.slot);
    for (let guard = 0; guard < 100_000; guard++) {
      if (idx + 1 >= riff.events.length) {
        clicksAlt(pass, ev.slot, riff.total, origin);
        if (pass + 1 >= passCount()) {
          const endRec = Math.min(recAt(t, pass, riff.total), segmentEnd(t, lastAbs));
          if (!s.loop) {
            later(stop, origin + endRec * s.scale - engine.now());
            return;
          }
          // looping: the top comes straight after the end, without the lead-in
          origin = origin + endRec * s.scale - recAt(t, 0, 0) * s.scale;
          pass = 0;
        } else pass++;
        idx = 0;
        riff = riffOf(pass);
        ev = riff?.events[0];
        if (!riff || !ev) return stop();
        clicksAlt(pass, 0, ev.slot, origin);
      } else {
        const nx = riff.events[idx + 1];
        clicksAlt(pass, ev.slot, nx.slot, origin);
        idx++;
        ev = nx;
      }
      const abs = absSlot(t, pass, ev.slot);
      const rec = recordTime(t, abs);
      const due = origin + rec * s.scale;
      // cut: the record has moved on to the next line, or this would sound before the note already played
      if (abs < t.skipBefore - 1e-9 || rec >= segmentEnd(t, abs) - 1e-9 || due < s.nextAt - 1e-6) continue;
      // never schedule into the past (e.g. right after a tempo change), or notes bunch up and fire at once
      const at = Math.max(due, engine.now() + 0.02);
      const nPass = pass;
      const nIdx = idx;
      soundEvent(ev, at, nPass);
      later(() => {
        if (!s.playing) return;
        s.origin = origin;
        setPos(nPass, nIdx);
        s.nextAt = at;
        scheduleNextAlt();
      }, at - engine.now());
      return;
    }
    stop();
  };

  /** Synced only: play from the top after the synced lead-in, so pressing Play with the record lines up. */
  const startSyncedFromTop = () => {
    const s = r.current;
    if (!engine) return;
    const t = s.timing!;
    // skip events the sync drops at the start (a shorter intro on the record): join at the first kept one
    let pass = 0;
    let idx = 0;
    for (let p = 0; p < passCount(); p++) {
      const rf = riffOf(p);
      const k = rf?.events.findIndex((e) => absSlot(t, p, e.slot) >= t.skipBefore - 1e-9) ?? -1;
      if (k >= 0) {
        pass = p;
        idx = k;
        break;
      }
    }
    const riff = riffOf(pass);
    const first = riff?.events[idx];
    if (!riff || !first) return;
    if (pass !== 0 || idx !== 0) setPos(pass, idx);
    const now = engine.now();
    const lead = recAt(t, pass, first.slot) * (s.song.meta.bpm / s.bpm);
    leadInTo(now + Math.max(0.08, lead));
  };

  /** Synced only: sound the current event at `t0` (no count-in) and carry on from there. */
  const leadInTo = (t0: number) => {
    const s = r.current;
    if (!engine) return;
    const riff = riffOf(s.pos.pass);
    if (!riff) return;
    s.countEnd = 0;
    s.nextAt = t0;
    setOrigin(t0);
    s.leadIn = true;
    soundEvent(riff.events[s.pos.idx], t0, s.pos.pass);
    later(() => {
      s.leadIn = false;
      if (s.playing) scheduleNextAlt();
    }, t0 - engine.now());
  };

  const applySync = (next: SongSync | null, follow: boolean) => {
    const s = r.current;
    s.sync = next;
    s.followSync = follow;
    s.timing = next && follow ? buildSyncTiming(s.song, next) : null;
    setSyncState(next);
    setFollowSyncState(follow);
  };

  const persist = (next: SongSync | null) => {
    const save = r.current.persistSync;
    if (!save) return;
    setSyncSaving(true);
    setSyncError(null);
    save(next)
      .catch((e: unknown) => setSyncError(errorMessage(e)))
      .finally(() => setSyncSaving(false));
  };

  const setFollowSync = (v: boolean) => {
    if (v === r.current.followSync) return;
    stop(); // the two timings don't line up mid-song; start again from where you are
    applySync(r.current.sync, v);
  };

  const clearSync = () => {
    stop();
    applySync(null, true);
    persist(null);
  };

  /** Read-only: the recording time of the current position (see PlayerState.syncClock). */
  const syncClock = (): SyncClock | null => {
    const s = r.current;
    if (!syncedNow() || !engine) return null;
    const ev = riffOf(s.pos.pass)?.events[s.pos.idx];
    if (!ev) return null;
    const rate = s.bpm / s.song.meta.bpm;
    const at = posRec();
    if (!s.playing) return { rec: at, rate, playing: false, countIn: false };
    const now = engine.now();
    // during the count-in, report the spot the song will start from
    if (now < s.countEnd) return { rec: at, rate, playing: true, countIn: true };
    // the guitar's own clock: every event is at origin + record time × scale, holds included. Use what is
    // HEARD now: the audio clock runs ahead of the speakers by the output delay (big on Bluetooth).
    const heard = now - (engine.outputLatency?.() ?? 0);
    return { rec: (heard - s.origin) / s.scale, rate, playing: true, countIn: false };
  };

  const adoptSync = (next: SongSync) => {
    stop();
    setSyncError(null);
    applySync(next, true);
  };

  const startNow = () => {
    const s = r.current;
    if (!engine) return;
    const riff = riffOf(s.pos.pass);
    if (!riff?.events.length) return;
    s.playing = true;
    setPlaying(true);
    s.leadIn = false;
    if (syncedNow() && s.pos.pass === 0 && s.pos.idx === 0) return startSyncedFromTop();
    const now = engine.now();
    startAt(now + 0.08, s.countIn ? 0 : 4);
  };

  /**
   * Count in from beat `fromBeat` (0–3; 4 = no count-in), first click at audio time `first`, then start the
   * current event on the next beat. Used by play and when the tempo changes during the count-in.
   */
  const startAt = (first: number, fromBeat: number) => {
    const s = r.current;
    if (!engine) return;
    const riff = riffOf(s.pos.pass);
    if (!riff) return;
    const beat = 60 / s.bpm;
    const now = engine.now();
    let t0 = first;
    if (fromBeat < 4) {
      if (fromBeat === 0) setCountBeat(0);
      for (let i = fromBeat; i < 4; i++) {
        const at = first + (i - fromBeat) * beat;
        if (s.sound !== "off") engine.click(i === 0, at);
        later(() => s.playing && setCountBeat(i + 1), at - now);
      }
      t0 = first + (4 - fromBeat) * beat;
      s.countStart = first - fromBeat * beat;
      s.countEnd = t0;
      later(() => setCountBeat(null), t0 - now);
    } else {
      s.countEnd = 0;
    }
    s.nextAt = t0;
    if (syncedNow()) setOrigin(t0);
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
      const oldBeat = 60 / oldBpm;
      const heard = Math.min(4, Math.max(0, Math.floor((now - s.countStart) / oldBeat) + 1));
      const nextOld = s.countStart + heard * oldBeat;
      const gap = Math.max(0.03, (nextOld - now) * (oldBpm / s.bpm));
      startAt(now + gap, heard);
      return;
    }
    if (s.leadIn && now < s.nextAt) {
      // synced lead-in still running: stretch what's left of it to the new tempo
      leadInTo(now + (s.nextAt - now) * (oldBpm / s.bpm));
      return;
    }
    if (syncedNow()) {
      // synced, mid-song: keep the record time we're at now and re-derive the origin for the new tempo
      const rec = (now - s.origin) / s.scale;
      s.scale = s.song.meta.bpm / s.bpm;
      s.origin = now - rec * s.scale;
      s.nextAt = s.origin + posRec() * s.scale;
      scheduleNextAlt();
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
    if (s.taps.length >= 2) setBpm(60000 / ((s.taps[s.taps.length - 1] - s.taps[0]) / (s.taps.length - 1)));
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
  const bar = Math.floor(event.slot / 16) + 1;
  const beat = Math.floor((event.slot % 16) / 4) + 1;
  const sub = ["", " e", " &", " a"][event.slot % 4];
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
    sync,
    followSync,
    setFollowSync,
    synced: part === "song" && !!sync && followSync,
    syncSaving,
    syncError,
    clearSync,
    adoptSync,
    syncClock,
  };
}
