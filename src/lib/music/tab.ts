import { chordSpans, type Riff } from "@/lib/song/schema";
import { FOUR_FOUR, barTicks, quarterStart, strumDirection, tripletBeats, type TimeSignature } from "./meter";

/** One note in a tab event. `s` = string index (0 = high e), `f` = TAB fret (counted from the capo). */
export type TabNote = {
  s: number;
  f: number;
  /** Reached by sliding: no re-pick, glide from `from`. */
  slide: boolean;
  /** For slides: the fret the slide starts from. */
  from?: number;
  /** Tied from the previous note on the string: keeps ringing, not picked again. */
  tie?: boolean;
  /** Muted (x) note. */
  mute?: boolean;
  /** Bent up by `amount` semitones after the pick; `release` brings it back down. */
  bend?: { amount: number; release?: boolean };
  /** Ring length in ticks, when the song gives one. */
  duration?: number;
};

/** Notes that start on the same tick. `slot` is the tick inside the riff (24 per quarter note). */
export type TabEvent = {
  slot: number;
  notes: TabNote[];
  /** Strum direction for this event when it is strummed (3+ strings), from its place in the beat. */
  dir?: "down" | "up";
};

/** A chord's stretch of the riff, in ticks. */
export type RiffSegment = { name: string; startSlot: number; slots: number };

export type ParsedRiff = {
  riff: Riff;
  events: TabEvent[];
  /** Total ticks (riff.length). */
  total: number;
  /** The meter the riff is played in. */
  meter: TimeSignature;
  /** Ticks per bar of that meter. */
  barTicks: number;
  /** Lowest and highest fretted (non-open) TAB fret; both 0 when every note is open. */
  minF: number;
  maxF: number;
  segments: RiffSegment[];
  /** Chord name in effect at a tick. */
  chordAtSlot(slot: number): string;
};

/** The riff's notes grouped by tick, in time order: the playback events. */
export function riffEvents(riff: Pick<Riff, "notes">): TabEvent[] {
  const bySlot = new Map<number, TabNote[]>();
  for (const n of riff.notes) {
    let notes = bySlot.get(n.slot);
    if (!notes) bySlot.set(n.slot, (notes = []));
    const note: TabNote = { s: n.string, f: n.fret, slide: !!n.slide };
    if (n.slide) note.from = n.slide.from;
    if (n.tie) note.tie = true;
    if (n.mute) note.mute = true;
    if (n.bend) note.bend = n.bend.release ? { amount: n.bend.amount, release: true } : { amount: n.bend.amount };
    if (n.duration) note.duration = n.duration;
    notes.push(note);
  }
  return [...bySlot.keys()]
    .sort((a, b) => a - b)
    .map((slot) => ({ slot, notes: bySlot.get(slot)!.sort((a, b) => a.s - b.s) }));
}

/**
 * Events plus the derived facts the player needs (meter, fret range, chord segments, strum directions).
 * `meter` is the riff's meter; riffMeter(song, riff) gives it. A riff's own timeSignature always wins.
 */
export function parseRiff(riff: Riff, meter: TimeSignature = FOUR_FOUR): ParsedRiff {
  const ts = riff.timeSignature ?? meter;
  const events = riffEvents(riff);
  const triplets = tripletBeats(
    events.map((e) => e.slot),
    ts,
  );
  for (const e of events) e.dir = strumDirection(e.slot, ts, triplets.has(quarterStart(e.slot, ts)));
  const segments: RiffSegment[] = chordSpans(riff).map((s) => ({ name: s.name, startSlot: s.start, slots: s.end - s.start }));
  const fretted = riff.notes.filter((n) => !n.mute && n.fret > 0).map((n) => n.fret);
  const minF = fretted.length ? Math.min(...fretted) : 0;
  const maxF = fretted.length ? Math.max(...fretted) : 0;
  const chordAtSlot = (slot: number) => {
    let cur = segments[0]?.name ?? "";
    for (const seg of segments) if (seg.startSlot <= slot) cur = seg.name;
    return cur;
  };
  return { riff, events, total: riff.length, meter: ts, barTicks: barTicks(ts), minF, maxF, segments, chordAtSlot };
}
