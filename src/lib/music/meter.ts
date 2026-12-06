/*
 * Meter and tick arithmetic for song format v3. Pure and browser-safe; no runtime import of the schema.
 *
 * Time inside a riff is counted in ticks, 24 to a quarter note: a 16th is 6 ticks, a 32nd 3, an 8th
 * triplet 8 and a 16th triplet 4. A bar of `beats`/`unit` is beats × (4 / unit) × 24 ticks: 96 in 4/4,
 * 72 in 3/4 and 6/8, 84 in 7/8, 144 in 12/8.
 *
 * Tempo: `meta.bpm` always counts quarter notes, so one tick lasts 60 / bpm / 24 seconds in every meter.
 * Compound meters (6/8, 9/8, 12/8, and the same over 16) are felt in dotted beats: the metronome clicks
 * the dotted quarter (36 ticks in x/8), and `pulseBpm()` gives that pulse's tempo for display.
 */

export type TimeSignature = { beats: number; unit: number };

/** Ticks per quarter note. */
export const TICKS_PER_QUARTER = 24;
/** One 16th note, the v2 slot. */
export const TICKS_PER_16TH = 6;
export const FOUR_FOUR: TimeSignature = Object.freeze({ beats: 4, unit: 4 });

/** Ticks in one written beat (the unit note): 24 for a quarter, 12 for an eighth, 48 for a half. */
export function unitTicks(ts: TimeSignature): number {
  return (4 / ts.unit) * TICKS_PER_QUARTER;
}

/** Ticks in one bar: beats × (4 / unit) × 24. */
export function barTicks(ts: TimeSignature): number {
  return ts.beats * unitTicks(ts);
}

/** 6/8, 9/8, 12/8 (and 6/16 …): felt in dotted beats of three units each. 3/8 counts as simple. */
export function isCompound(ts: TimeSignature): boolean {
  return ts.unit >= 8 && ts.beats >= 6 && ts.beats % 3 === 0;
}

/** Ticks between metronome clicks: the dotted beat in compound meters, otherwise the written beat. */
export function pulseTicks(ts: TimeSignature): number {
  return isCompound(ts) ? 3 * unitTicks(ts) : unitTicks(ts);
}

/** Clicks per bar: 4 in 4/4, 3 in 3/4, 2 in 6/8, 4 in 12/8, 7 in 7/8. */
export function pulsesPerBar(ts: TimeSignature): number {
  return barTicks(ts) / pulseTicks(ts);
}

/** Seconds per tick at a quarter-note tempo. */
export function secondsPerTick(bpm: number): number {
  return 60 / bpm / TICKS_PER_QUARTER;
}

/** Seconds from tick 0 to `ticks` at a quarter-note tempo: ticks × 60 / (bpm × 24), one rounding. */
export function secondsAt(ticks: number, bpm: number): number {
  return (ticks * 60) / (bpm * TICKS_PER_QUARTER);
}

/** Tempo of the metronome pulse for a quarter-note bpm (dotted quarter = bpm × 2/3 in x/8 compound meters). */
export function pulseBpm(bpm: number, ts: TimeSignature): number {
  return (bpm * TICKS_PER_QUARTER) / pulseTicks(ts);
}

/** Quarter-note bpm for a tempo given in the meter's pulse (the inverse of pulseBpm). */
export function quarterBpm(pulse: number, ts: TimeSignature): number {
  return (pulse * pulseTicks(ts)) / TICKS_PER_QUARTER;
}

export const meterLabel = (ts: TimeSignature) => `${ts.beats}/${ts.unit}`;

/** Metronome clicks for ticks in [from, to) of a riff in meter `ts`: one per pulse, accented on bar starts. */
export function clickTicks(from: number, to: number, ts: TimeSignature): { tick: number; accent: boolean }[] {
  const p = pulseTicks(ts);
  const bar = barTicks(ts);
  const out: { tick: number; accent: boolean }[] = [];
  for (let k = Math.ceil(from / p) * p; k < to; k += p) out.push({ tick: k, accent: k % bar === 0 });
  return out;
}

export type Count = {
  /** 1-based bar inside the riff. */
  bar: number;
  /** 1-based count inside the bar: quarter beats in 4/4, eighths in 6/8 and 7/8, half notes in 2/2. */
  beat: number;
  /** "", " e", " &", " a", " trip", " let", or "" for anything finer. */
  sub: string;
};

/**
 * The count for a tick. The counted unit is the written beat (the eighth in 6/8 and 7/8, so 6/8 counts
 * "1 2 3 4 5 6"). Inside a beat, halves are "&", quarters "e" and "a", thirds "trip" and "let".
 */
export function countAt(tick: number, ts: TimeSignature = FOUR_FOUR): Count {
  const bar = barTicks(ts);
  const unit = unitTicks(ts);
  const inBar = ((tick % bar) + bar) % bar;
  const off = inBar % unit;
  let sub = "";
  if (off > 0) {
    if (off * 2 === unit) sub = " &";
    else if (off * 4 === unit) sub = " e";
    else if (off * 4 === unit * 3) sub = " a";
    else if (off * 3 === unit) sub = " trip";
    else if (off * 3 === unit * 2) sub = " let";
  }
  return { bar: Math.floor(tick / bar) + 1, beat: Math.floor(inBar / unit) + 1, sub };
}

/** Finest-first candidates for a beat's tab columns: 16ths, 8th triplets, 16th triplets, 32nds, then finer. */
const COLUMN_STEPS = [6, 8, 4, 3, 2, 1];

/**
 * The column step (ticks) for drawing one beat of tab: the coarsest of 16ths, 8th triplets, 16th triplets,
 * 32nds … that holds every onset offset in the beat. A straight beat keeps 16th columns, a triplet beat gets 3.
 */
export function columnStep(offsets: readonly number[], beatLength: number): number {
  for (const step of COLUMN_STEPS) if (beatLength % step === 0 && offsets.every((o) => o % step === 0)) return step;
  return 1;
}

/**
 * Strum direction for a chord on `tick` of a riff in meter `ts`.
 * - Simple meters, on the quarter-note grid from the bar start: down on the beat, up on the "&" and on the
 *   16th offbeats ("e", "a").
 * - Triplets inside a quarter: "trip" is an up. "let" is an up too (a swung "&"), unless the beat also has a
 *   "trip", and then the triplet is played down-up-down.
 * - Compound meters, inside each dotted beat: the three eighths go down-up-down; 16ths between them are ups.
 */
export function strumDirection(tick: number, ts: TimeSignature = FOUR_FOUR, tripletBeat = false): "down" | "up" {
  const inBar = ((tick % barTicks(ts)) + barTicks(ts)) % barTicks(ts);
  if (isCompound(ts)) {
    const unit = unitTicks(ts);
    const off = inBar % pulseTicks(ts);
    if (off % unit !== 0) return "up";
    return off / unit === 1 ? "up" : "down";
  }
  const off = inBar % TICKS_PER_QUARTER;
  if (off === 0) return "down";
  if (off === 16) return tripletBeat ? "down" : "up";
  return "up";
}

/** The tick where the quarter note holding `tick` starts, counting quarters from the bar line. */
export function quarterStart(tick: number, ts: TimeSignature = FOUR_FOUR): number {
  const bar = barTicks(ts);
  const inBar = ((tick % bar) + bar) % bar;
  return tick - (inBar % TICKS_PER_QUARTER);
}

/** Quarter beats (by quarterStart) holding a triplet "trip" onset (offset 8): their "let" is strummed down. */
export function tripletBeats(ticks: readonly number[], ts: TimeSignature = FOUR_FOUR): Set<number> {
  const out = new Set<number>();
  if (isCompound(ts)) return out;
  const bar = barTicks(ts);
  for (const t of ticks) {
    const inBar = ((t % bar) + bar) % bar;
    if (inBar % TICKS_PER_QUARTER === 8) out.add(t - 8);
  }
  return out;
}

/** Accent for a tick: bar start 1.12, other pulses 1, 8th-grid (or triplet) offbeats 0.88, finer notes 0.8. */
export function accentAt(tick: number, ts: TimeSignature = FOUR_FOUR): number {
  const bar = barTicks(ts);
  const inBar = ((tick % bar) + bar) % bar;
  if (inBar === 0) return 1.12;
  const p = pulseTicks(ts);
  if (inBar % p === 0) return 1;
  const half = isCompound(ts) ? unitTicks(ts) : p / 2;
  if (Number.isInteger(half) && inBar % half === 0) return 0.88;
  if (!isCompound(ts) && inBar % (p / 3) === 0) return 0.88;
  return 0.8;
}

/** True on a pulse (a metronome click). */
export function onPulse(tick: number, ts: TimeSignature = FOUR_FOUR): boolean {
  const bar = barTicks(ts);
  return (((tick % bar) + bar) % bar) % pulseTicks(ts) === 0;
}

/** Backbeat for strums: beats 2 and 4 of 4/4 (every even pulse in simple meters with an even pulse count). */
export function isBackbeat(tick: number, ts: TimeSignature = FOUR_FOUR): boolean {
  if (isCompound(ts)) return false;
  const n = pulsesPerBar(ts);
  if (n % 2 !== 0) return false;
  const bar = barTicks(ts);
  const inBar = ((tick % bar) + bar) % bar;
  const p = pulseTicks(ts);
  return inBar % p === 0 && (inBar / p) % 2 === 1;
}

/** Bend amounts in semitones, as stored. */
export const BEND_AMOUNTS = [0.5, 1, 1.5, 2] as const;
export type BendAmount = (typeof BEND_AMOUNTS)[number];

/** Guitar notation for a bend: ¼ (0.5 semitone), ½ (1), ¾ (1.5), full (2). */
export function bendLabel(amount: number): string {
  return amount === 0.5 ? "¼" : amount === 1 ? "½" : amount === 1.5 ? "¾" : amount === 2 ? "full" : `${amount}`;
}

/** Nearest stored bend amount for any semitone value (0.25 → 0.5, 2.6 → 2). */
export function nearestBend(semitones: number): BendAmount {
  let best: BendAmount = BEND_AMOUNTS[0];
  for (const a of BEND_AMOUNTS) if (Math.abs(a - semitones) < Math.abs(best - semitones)) best = a;
  return best;
}
