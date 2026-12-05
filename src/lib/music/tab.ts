import { chordSpans, type Riff } from "@/lib/song/schema";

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
};

/** Notes that start on the same slot. `slot` is the 16th-note position within the riff. */
export type TabEvent = { slot: number; notes: TabNote[] };

/** A chord's stretch of the riff, in slots. */
export type RiffSegment = { name: string; startSlot: number; slots: number };

export type ParsedRiff = {
  riff: Riff;
  events: TabEvent[];
  /** Total 16th-note slots (riff.length). */
  total: number;
  /** Lowest and highest fretted (non-open) TAB fret; both 0 when every note is open. */
  minF: number;
  maxF: number;
  segments: RiffSegment[];
  /** Chord name in effect at a slot. */
  chordAtSlot(slot: number): string;
};

/** The riff's notes grouped by slot, in slot order: the playback events. */
export function riffEvents(riff: Pick<Riff, "notes">): TabEvent[] {
  const bySlot = new Map<number, TabNote[]>();
  for (const n of riff.notes) {
    let notes = bySlot.get(n.slot);
    if (!notes) bySlot.set(n.slot, (notes = []));
    const note: TabNote = { s: n.string, f: n.fret, slide: !!n.slide };
    if (n.slide) note.from = n.slide.from;
    if (n.tie) note.tie = true;
    if (n.mute) note.mute = true;
    notes.push(note);
  }
  return [...bySlot.keys()]
    .sort((a, b) => a - b)
    .map((slot) => ({ slot, notes: bySlot.get(slot)!.sort((a, b) => a.s - b.s) }));
}

/** Events plus the derived facts the player needs (fret range, chord segments). */
export function parseRiff(riff: Riff): ParsedRiff {
  const events = riffEvents(riff);
  const segments: RiffSegment[] = chordSpans(riff).map((s) => ({ name: s.name, startSlot: s.start, slots: s.end - s.start }));
  const fretted = riff.notes.filter((n) => !n.mute && n.fret > 0).map((n) => n.fret);
  const minF = fretted.length ? Math.min(...fretted) : 0;
  const maxF = fretted.length ? Math.max(...fretted) : 0;
  const chordAtSlot = (slot: number) => {
    let cur = segments[0]?.name ?? "";
    for (const seg of segments) if (seg.startSlot <= slot) cur = seg.name;
    return cur;
  };
  return { riff, events, total: riff.length, minF, maxF, segments, chordAtSlot };
}
