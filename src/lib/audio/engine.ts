/*
 * Playback sound for the Play view. Browser-only.
 *
 * Voices: real steel-string acoustic samples (soundfont-player, MusyngKite "acoustic_guitar_steel"),
 * falling back to the Karplus–Strong synth from catalogue/_shared/audio.js when the samples can't load.
 * Everything is scheduled on the AudioContext clock; the caller (usePlayer) schedules one event ahead.
 *
 * - planEvent() turns a tab event into timed notes: dynamics × accent, and with Natural feel a few ms of
 *   timing drift, ±9% velocity, ±4 cents, and a low-to-high roll when several strings sound together.
 * - play() keeps one voice per string: a new note stops the previous one on that string; a slide glides
 *   the ringing note's pitch instead of re-picking. A bend uses the same glide on the note just picked:
 *   up by its semitones shortly after the attack, and back down again when it is released.
 * - click() is the metronome. It is never humanised.
 */

import type { TabNote } from "@/lib/music/tab";
import { midiFor, OPEN_MIDI } from "@/lib/music/notes";
import { velocityFor } from "@/lib/music/dynamics";
import { FOUR_FOUR, barTicks, isBackbeat, onPulse, secondsPerTick, strumDirection, type TimeSignature } from "@/lib/music/meter";
import { KarplusSynth, type KarplusVoice } from "./karplus";

export { strumDirection };

export type SoundStatus = "idle" | "loading" | "samples" | "synth";

/** One note ready to schedule. `when` is AudioContext time in seconds. */
export type PlannedNote = {
  string: number;
  midi: number;
  when: number;
  /** Accent × dynamic × (Natural feel ±9%). 1 ≈ mf on a beat. */
  velocity: number;
  /** Cents. */
  detune: number;
  /** Slide target: glide the note ringing on this string instead of plucking. */
  slide: boolean;
  /**
   * Bend: after the pick, glide up `semitones` starting at `upAt` over `glide` seconds; with `downAt`, glide
   * back to the fretted pitch from then (a release).
   */
  bend?: { semitones: number; upAt: number; glide: number; downAt?: number };
};

export type PlanOptions = {
  /** Tick of the event inside its riff, 24 per quarter note (drives the accent and the strum direction). */
  slot: number;
  /** The riff's meter. Default 4/4. */
  meter?: TimeSignature;
  /** Strum direction worked out by parseRiff (it knows the triplets around the event). Default: from the tick. */
  dir?: "down" | "up";
  /** Seconds per tick at the current tempo; with `span`, times a bend's release. Default 90 bpm. */
  secPerTick?: number;
  /** Ticks until the next event on the timeline; a note's own duration wins. Default one beat. */
  span?: number;
  capo: number;
  /** Section dynamic gain (DYN_GAIN). */
  dynGain: number;
  natural: boolean;
  /** Open-string MIDI, high e first. */
  open?: readonly number[];
  random?: () => number;
};

/**
 * When a bend moves: up from 30 ms after the pick over a quarter of the note (40 to 120 ms), and with a
 * release, back down from 60% of the note (at least 150 ms after the pick). `noteSec` is how long the note
 * rings before the next one.
 */
export function planBend(bend: { amount: number; release?: boolean }, when: number, noteSec: number): NonNullable<PlannedNote["bend"]> {
  const glide = Math.min(0.12, Math.max(0.04, noteSec * 0.25));
  const out: NonNullable<PlannedNote["bend"]> = { semitones: bend.amount, upAt: when + 0.03, glide };
  if (bend.release) out.downAt = when + Math.max(0.15, noteSec * 0.6);
  return out;
}

/**
 * A chord of 3+ strings struck together is strummed like a hand would: down strokes roll low → high across all
 * its strings, up strokes roll high → low and catch only the top four strings, softer. The strum is quicker
 * and tighter when it's loud, looser when soft; the first strings hit a little harder than the last; beat 1
 * and the backbeats (2 and 4) are accented. Two-string and single notes are picked as before.
 */
export function planEvent(notes: readonly TabNote[], at: number, opts: PlanOptions): PlannedNote[] {
  const { slot, capo, dynGain, natural, open = OPEN_MIDI, random = Math.random, meter = FOUR_FOUR } = opts;
  const rnd = (a: number) => (random() * 2 - 1) * a;
  const base = at + (natural ? 0.004 + rnd(0.009) : 0);
  const spt = opts.secPerTick ?? secondsPerTick(90);
  const bendOf = (n: TabNote, when: number) =>
    n.bend && !n.mute ? { bend: planBend(n.bend, when, (n.duration ?? opts.span ?? 24) * spt) } : {};
  // a tied note keeps ringing from the previous one, so it isn't picked again
  const picked = notes.filter((n) => !n.tie);
  const strum = picked.length >= 3;

  if (!strum) {
    const ordered = [...picked].sort((x, y) => y.s - x.s); // low string first
    return ordered.map((n, i) => {
      const roll = ordered.length > 1 ? i * (natural ? 0.011 + random() * 0.006 : 0.008) : 0;
      const v = velocityFor(slot, n.s, meter);
      const when = Math.max(0, base + roll);
      return {
        string: n.s,
        midi: midiFor(n.s, n.f, capo, open),
        when,
        // a muted (x) note is a soft, short thud rather than a ringing pitch
        velocity: (natural ? v * (1 + rnd(0.09)) : v) * dynGain * (n.mute ? 0.35 : 1),
        detune: natural ? rnd(4) : 0,
        slide: n.slide,
        ...bendOf(n, when),
      };
    });
  }

  const dir = opts.dir ?? strumDirection(slot, meter);
  // down: low string first (5 = low E); up: high string first, top four strings only
  const ordered =
    dir === "down" ? [...picked].sort((x, y) => y.s - x.s) : [...picked].sort((x, y) => x.s - y.s).filter((n) => n.s <= 3);
  const bar = barTicks(meter);
  const accent = ((slot % bar) + bar) % bar === 0 ? 1.15 : isBackbeat(slot, meter) ? 1.07 : onPulse(slot, meter) ? 1 : 0.92;
  const stroke = (dir === "down" ? 1 : 0.72) * accent * (natural ? 1 + rnd(0.08) : 1);
  // total time across the strings: ~16 ms for a hard stroke, up to ~32 ms for a soft one
  const spread = Math.max(0.012, 0.04 - 0.02 * Math.min(1.2, stroke * dynGain)) * (natural ? 1 + rnd(0.2) : 1);
  const gap = ordered.length > 1 ? spread / (ordered.length - 1) : 0;
  return ordered.map((n, i) => {
    const taper = 1 - 0.05 * i; // the pick loses a little energy as it crosses the strings
    const jitter = natural ? rnd(gap * 0.25) : 0;
    const when = Math.max(0, base + i * gap + (i > 0 ? jitter : 0));
    return {
      string: n.s,
      midi: midiFor(n.s, n.f, capo, open),
      when,
      velocity: stroke * taper * dynGain * (n.mute ? 0.35 : 1),
      detune: natural ? rnd(4) : 0,
      slide: n.slide,
      ...bendOf(n, when),
    };
  });
}

/** What usePlayer needs from a sound engine. AudioEngine implements it; tests use a fake. */
export interface PlayerEngine {
  readonly status: SoundStatus;
  subscribe(listener: () => void): () => void;
  /** Start loading the samples. Resolves when ready (or fell back to the synth). Never rejects. */
  load(): Promise<void>;
  /** Audio clock, seconds. */
  now(): number;
  /** Resume a suspended context (call from a user gesture). */
  resume(): void;
  play(notes: readonly PlannedNote[]): void;
  click(accent: boolean, when?: number): void;
  stopAll(): void;
  /** Cancel notes and clicks scheduled to start in the future, e.g. after a tempo change. Ringing notes keep ringing. */
  cancelFuture?(): void;
  /** Seconds between scheduling a sound and hearing it (the device's output delay, large on Bluetooth). */
  outputLatency?(): number;
}

/** glide(): pitch ratio `ratio` (relative to the picked note) reached `dur` seconds after `when`, starting from ratio `from`. */
type Voice = { start: number; midi: number; stop(when: number): void; glide(ratio: number, when: number, from?: number, dur?: number): void };

/** The node soundfont-player's play() really returns (sample-player). Its .d.ts says Player. */
type SampleNode = GainNode & { source: AudioBufferSourceNode; stop(when?: number): void };
type SamplePlayer = {
  play(note: number | string, when?: number, options?: Record<string, number | boolean>): SampleNode | undefined;
  stop(when?: number): unknown;
};

const SAMPLE_TIMEOUT_MS = 20_000;
const RELEASE = 0.09;
const centsToRate = (c: number) => Math.pow(2, c / 1200);

/* Guitar volume, shared by every engine on the page and remembered in this browser (0 to 1.5, 1 = normal). */
const GUITAR_VOLUME_KEY = "gt-guitar-volume";
const engines = new Set<AudioEngine>();
let guitarVolume = (() => {
  try {
    const v = Number(globalThis.localStorage?.getItem(GUITAR_VOLUME_KEY));
    return Number.isFinite(v) && v > 0 ? Math.min(1.5, v) : 1;
  } catch {
    return 1;
  }
})();

const volumeListeners = new Set<() => void>();

export function getGuitarVolume(): number {
  return guitarVolume;
}

/** For useSyncExternalStore: re-render when the guitar volume changes. */
export function subscribeGuitarVolume(listener: () => void) {
  volumeListeners.add(listener);
  return () => {
    volumeListeners.delete(listener);
  };
}

export function setGuitarVolume(v: number) {
  guitarVolume = Math.max(0, Math.min(1.5, v));
  try {
    globalThis.localStorage?.setItem(GUITAR_VOLUME_KEY, String(guitarVolume));
  } catch {
    // storage blocked: the setting lasts for this page only
  }
  engines.forEach((e) => e.applyVolume());
  volumeListeners.forEach((l) => l());
}

export class AudioEngine implements PlayerEngine {
  status: SoundStatus = "idle";
  /** Why the samples didn't load, when status is "synth". */
  fallbackReason: string | null = null;

  private ctx: AudioContext | null = null;
  private room: GainNode | null = null;
  private master: GainNode | null = null;
  private samples: SamplePlayer | null = null;
  private synth: KarplusSynth | null = null;
  private loading: Promise<void> | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly strings: (Voice | undefined)[] = [];
  private readonly voices: Voice[] = [];
  private readonly clicks = new Map<OscillatorNode, number>();

  constructor(private readonly createContext: () => AudioContext = defaultContext) {
    engines.add(this);
  }

  outputLatency(): number {
    const ctx = this.ctx as (AudioContext & { outputLatency?: number }) | null;
    if (!ctx) return 0;
    const v = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
    return Number.isFinite(v) ? Math.min(0.5, Math.max(0, v)) : 0;
  }

  /** Apply the shared guitar volume to this engine's output (notes only; the click stays as it is). */
  applyVolume() {
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(guitarVolume, this.ctx.currentTime, 0.03);
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setStatus(s: SoundStatus) {
    this.status = s;
    this.listeners.forEach((l) => l());
  }

  /** Create the context and the shared room: small generated-impulse reverb + gentle compressor. */
  private ensure(): AudioContext {
    if (this.ctx) return this.ctx;
    const ctx = this.createContext();
    const sr = ctx.sampleRate;
    const room = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 3;
    comp.attack.value = 0.01;
    comp.release.value = 0.25;
    const irLen = Math.floor(sr * 1.4);
    const ir = ctx.createBuffer(2, irLen, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      let lpv = 0;
      for (let i = 0; i < irLen; i++) {
        lpv += 0.25 * (Math.random() * 2 - 1 - lpv);
        d[i] = lpv * Math.pow(1 - i / irLen, 3.2);
      }
    }
    const verb = ctx.createConvolver();
    verb.buffer = ir;
    const dry = ctx.createGain();
    dry.gain.value = 0.85;
    const wet = ctx.createGain();
    wet.gain.value = 0.22;
    room.connect(dry);
    room.connect(verb);
    verb.connect(wet);
    dry.connect(comp);
    wet.connect(comp);
    const master = ctx.createGain();
    master.gain.value = guitarVolume;
    comp.connect(master);
    master.connect(ctx.destination);
    this.ctx = ctx;
    this.room = room;
    this.master = master;
    return ctx;
  }

  load(): Promise<void> {
    if (this.loading) return this.loading;
    const ctx = this.ensure();
    this.setStatus("loading");
    this.loading = (async () => {
      try {
        type SF = { instrument: typeof import("soundfont-player").instrument };
        const mod = (await import("soundfont-player")) as unknown as SF & { default?: SF };
        const Soundfont: SF = typeof mod.instrument === "function" ? mod : mod.default!;
        const player = await withTimeout(
          Soundfont.instrument(ctx, "acoustic_guitar_steel", { soundfont: "MusyngKite", destination: this.room }),
          SAMPLE_TIMEOUT_MS,
        );
        this.samples = player as unknown as SamplePlayer;
        this.setStatus("samples");
      } catch (err) {
        this.fallbackReason = err instanceof Error ? err.message : String(err);
        this.useSynth();
      }
    })();
    return this.loading;
  }

  private useSynth() {
    const ctx = this.ensure();
    this.synth ??= new KarplusSynth(ctx, this.room!);
    this.setStatus("synth");
  }

  now() {
    return this.ensure().currentTime;
  }

  resume() {
    const ctx = this.ensure();
    if (ctx.state === "suspended") void ctx.resume();
  }

  play(notes: readonly PlannedNote[]) {
    const ctx = this.ensure();
    if (!this.samples && !this.synth) this.useSynth(); // played before load(): the synth answers at once
    this.prune(ctx.currentTime);
    for (const n of notes) {
      const ringing = this.strings[n.string];
      if (n.slide && ringing && ringing.start <= n.when + 0.001) {
        ringing.glide(Math.pow(2, (n.midi - ringing.midi) / 12), n.when);
        continue;
      }
      ringing?.stop(n.when);
      const v = this.voice(ctx, n);
      if (!v) continue;
      this.strings[n.string] = v;
      this.voices.push(v);
      if (n.bend) {
        const ratio = Math.pow(2, n.bend.semitones / 12);
        v.glide(ratio, Math.max(n.bend.upAt, ctx.currentTime), 1, n.bend.glide);
        if (n.bend.downAt !== undefined) v.glide(1, Math.max(n.bend.downAt, ctx.currentTime), ratio, n.bend.glide);
      }
    }
  }

  private voice(ctx: AudioContext, n: PlannedNote): Voice | null {
    const when = Math.max(n.when, ctx.currentTime);
    if (this.samples) {
      const node = this.samples.play(n.midi, when, {
        gain: Math.min(2, 0.95 * n.velocity),
        cents: n.detune,
        release: RELEASE,
      });
      if (!node) return null;
      const rate = centsToRate(n.detune);
      return {
        start: when,
        midi: n.midi,
        stop: (at) => {
          try {
            node.stop(Math.max(at, when));
          } catch {
            // already stopped
          }
        },
        glide: (ratio, at, from = 1, dur = 0.08) => {
          node.source.playbackRate.setValueAtTime(rate * from, at);
          node.source.playbackRate.linearRampToValueAtTime(rate * ratio, at + dur);
        },
      };
    }
    const k: KarplusVoice = this.synth!.pluck(n.midi, when, { velocity: n.velocity, detune: n.detune });
    return { start: k.start, midi: n.midi, stop: k.stop, glide: k.glide };
  }

  private prune(now: number) {
    for (let i = this.voices.length - 1; i >= 0; i--) if (this.voices[i].start < now - 8) this.voices.splice(i, 1);
  }

  click(accent: boolean, when?: number) {
    const ctx = this.ensure();
    const t = Math.max(when ?? ctx.currentTime, ctx.currentTime);
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = accent ? 1600 : 1050;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(accent ? 0.35 : 0.22, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + 0.07);
    this.clicks.set(o, t);
    o.onended = () => this.clicks.delete(o);
  }

  cancelFuture() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime + 0.005;
    for (let i = this.voices.length - 1; i >= 0; i--) {
      const v = this.voices[i];
      if (v.start <= now) continue;
      v.stop(this.ctx.currentTime);
      this.voices.splice(i, 1);
      this.strings.forEach((sv, k) => {
        if (sv === v) this.strings[k] = undefined;
      });
    }
    this.synth?.cancelFuture(now);
    this.clicks.forEach((t, o) => {
      if (t <= now) return;
      try {
        o.stop();
      } catch {
        // already stopped
      }
      this.clicks.delete(o);
    });
  }

  stopAll() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const v of this.voices) v.stop(now);
    this.voices.length = 0;
    this.strings.length = 0;
    this.synth?.stopAll();
    this.clicks.forEach((_t, o) => {
      try {
        o.stop();
      } catch {
        // already stopped
      }
    });
    this.clicks.clear();
  }

  dispose() {
    engines.delete(this);
    this.stopAll();
    void this.ctx?.close();
    this.ctx = null;
  }
}

function defaultContext(): AudioContext {
  const Ctor =
    window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  return new Ctor();
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timed out after ${ms / 1000}s`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}
