/** Open-string MIDI notes in standard tuning, high e first (string index 0 = high e). */
export const OPEN_MIDI: readonly number[] = [64, 59, 55, 50, 45, 40];
/** Short string labels, high e first. */
export const STRING_NAMES: readonly string[] = ["e", "B", "G", "D", "A", "E"];
/** Long string labels for prose ("high e string"), high e first. */
export const STRING_LONG_NAMES: readonly string[] = ["high e", "B", "G", "D", "A", "low E"];

export const SHARP_NAMES: readonly string[] = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
export const FLAT_NAMES: readonly string[] = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];

/** Real fret for a TAB fret (tab frets count from the capo). */
export function physFret(tab: number, capo: number): number {
  return tab + capo;
}

/** Sounding MIDI note for a string (0 = high e) and TAB fret. `open` defaults to standard tuning. */
export function midiFor(string: number, tab: number, capo: number, open: readonly number[] = OPEN_MIDI): number {
  return open[string] + tab + capo;
}

export type NoteNameOptions = {
  /** true (default): the pitch that sounds, capo included. false: the note of the shape, as if no capo. */
  sounding?: boolean;
  /** Use flat names (B♭) instead of sharps (A♯). */
  flats?: boolean;
  /** Open-string MIDI notes, high e first. Defaults to standard tuning. */
  open?: readonly number[];
};

export function noteName(string: number, tab: number, capo: number, opts: NoteNameOptions = {}): string {
  const { sounding = true, flats = false, open = OPEN_MIDI } = opts;
  const midi = midiFor(string, tab, sounding ? capo : 0, open);
  return (flats ? FLAT_NAMES : SHARP_NAMES)[((midi % 12) + 12) % 12];
}

const PITCH_CLASS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Pitch class (0–11) of a note name like "E", "F#", "B♭". Returns NaN if it can't be read. */
export function pitchClass(name: string): number {
  const base = PITCH_CLASS[name[0]?.toUpperCase()];
  if (base === undefined) return NaN;
  const acc = name.slice(1);
  const shift = acc === "#" || acc === "♯" ? 1 : acc === "b" || acc === "♭" ? -1 : 0;
  return (base + shift + 12) % 12;
}

/**
 * Open-string MIDI notes (high e first) for a tuning written LOW to HIGH as in `meta.tuning`.
 * Each string takes the octave closest to its standard-tuning pitch.
 */
export function tuningToOpenMidi(tuning: readonly string[]): number[] {
  const lowToHigh = [...OPEN_MIDI].reverse();
  return tuning
    .map((name, i) => {
      const pc = pitchClass(name);
      const ref = lowToHigh[i] ?? lowToHigh[lowToHigh.length - 1];
      if (Number.isNaN(pc)) return ref;
      let diff = (pc - (ref % 12) + 12) % 12;
      if (diff > 6) diff -= 12;
      return ref + diff;
    })
    .reverse();
}
