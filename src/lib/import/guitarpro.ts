// Server-only: Guitar Pro / MusicXML import. Parses the file with alphaTab and converts the score to a
// song.json (format v3) whose notes sit on ticks, 24 per quarter note, in each bar's own time signature.
// Triplets and other tuplets on that grid are exact; only finer values are rounded. No Claude call for the music.
import * as alphaTab from "@coderline/alphatab";
import type { model } from "@coderline/alphatab";
import {
  validateSong,
  type ArrangementEntry,
  type Category,
  type ChordShape,
  type Dynamic,
  type Instrument,
  type Line,
  type Note as SongNote,
  type Riff,
  type Section,
  type Song,
  type TimeSignature,
} from "@/lib/song/schema";
import { barTicks as meterBarTicks, meterLabel, nearestBend, TICKS_PER_16TH } from "@/lib/music/meter";

type Score = model.Score;
type Track = model.Track;
type Staff = model.Staff;
type MasterBar = model.MasterBar;
type Note = model.Note;
type Chord = model.Chord;

/** File extensions that take the Guitar Pro / MusicXML path. */
export const SCORE_FILE_EXT = /\.(gp|gp3|gp4|gp5|gpx|gp7|xml|musicxml|mxl)$/i;

export function isScoreFile(fileName: string): boolean {
  return SCORE_FILE_EXT.test(fileName);
}

export class ScoreImportError extends Error {}

/** MIDI ticks per quarter note in alphaTab; the song uses 24, so one song tick is 40 alphaTab ticks. */
const MIDI_TICKS_PER_QUARTER = 960;
const MIDI_PER_TICK = MIDI_TICKS_PER_QUARTER / 24;
/** Bars per riff when the file has no section markers (and the longest stretch of a section per riff). */
export const BARS_PER_RIFF = 4;
/** Arrangement passes per section when the file has no section markers. */
export const PASSES_PER_SECTION = 4;
/** Bars per lyric line, before merging lines that hold too many words. */
export const BARS_PER_LINE = 2;

const SHARPS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLATS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
const KEY_SHARPS = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const KEY_FLATS = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];
/** alphaTab keeps non-breaking spaces from MusicXML text; names in the song use plain spaces. */
const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const pc = (midi: number) => ((midi % 12) + 12) % 12;

/* ------------------------------------------------------------ loading */

/** Parses Guitar Pro (3–7, GPX), MusicXML or compressed MusicXML (.mxl) bytes into an alphaTab score. */
export function loadScore(bytes: Uint8Array): Score {
  const settings = new alphaTab.Settings();
  try {
    return alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
  } catch (e) {
    throw new ScoreImportError(
      `Couldn't read this file as Guitar Pro or MusicXML (${(e as Error)?.message ?? String(e)}). Export it again from Guitar Pro or MuseScore and retry.`,
    );
  }
}

/* ------------------------------------------------------------ small, tested helpers */

/**
 * Song ticks (24 per quarter) for a written duration. whole = 96, half = 48, quarter = 24, eighth = 12,
 * 16th = 6, 32nd = 3; each dot adds half of the previous value; a tuplet scales by denominator / numerator
 * (a triplet eighth is 8, a triplet 16th 4). Only values finer than the grid come out fractional (a 64th is
 * 1.5, a quintuplet 16th 4.8); the importer rounds those positions to the nearest tick.
 */
export function durationToTicks(duration: number, dots = 0, tupletNumerator = -1, tupletDenominator = -1): number {
  const base = duration > 0 ? 96 / duration : 96 * -duration; // DoubleWhole = -2, QuadrupleWhole = -4
  let total = base;
  let add = base;
  for (let i = 0; i < dots; i++) {
    add /= 2;
    total += add;
  }
  if (tupletNumerator > 0 && tupletDenominator > 0) total *= tupletDenominator / tupletNumerator;
  return total;
}

const UNITS = [1, 2, 4, 8, 16] as const;

/**
 * The song meter for a bar's time signature. Units the format doesn't have (32nds, 64ths, odd values) are
 * rewritten over 16 with the beat count rounded, so the bar stays a whole number of ticks.
 */
export function meterFor(numerator: number, denominator: number): TimeSignature {
  const unit = UNITS.find((u) => u === denominator);
  if (unit) return { beats: Math.max(1, Math.min(64, numerator)), unit };
  return { beats: Math.max(1, Math.min(64, Math.round((numerator * 16) / denominator))), unit: 16 };
}

/** Ticks in a bar: numerator × 96 / denominator. 4/4 = 96, 3/4 = 72, 6/8 = 72, 7/8 = 84, 12/8 = 144. */
export function barTicks(numerator: number, denominator: number): number {
  return meterBarTicks(meterFor(numerator, denominator));
}

/**
 * Bend points (alphaTab: value in quarter tones, offset 0–60 along the note) → the song's bend: the highest
 * point in semitones, snapped to 0.5, 1, 1.5 or 2, and `release` when the bend comes back down at the end.
 * null for no bend or a bend that never rises.
 */
export function bendFromPoints(points: readonly { offset: number; value: number }[] | null | undefined): SongNote["bend"] | null {
  if (!points || points.length < 2) return null;
  const top = Math.max(...points.map((p) => p.value));
  if (top <= 0) return null;
  const sorted = [...points].sort((a, b) => a.offset - b.offset);
  const release = sorted[sorted.length - 1].value < top;
  const amount = nearestBend(top / 2);
  return release ? { amount, release: true } : { amount };
}

/** alphaTab DynamicValue (PPP = 0 … FFF = 7, PPPP.. = 8–10, FFFF.. = 11–13, accents 14+) → song dynamic. */
export function mapDynamic(value: number | undefined | null): Dynamic {
  switch (value) {
    case 0: // PPP
    case 1: // PP
    case 8: // PPPP
    case 9:
    case 10:
      return "pp";
    case 2:
      return "p";
    case 3:
      return "mp";
    case 4:
      return "mf";
    case 5: // F
    case 14: // SF
    case 15: // SFP
    case 16: // SFPP
    case 17: // FP
    case 18: // RF
    case 19: // RFZ
    case 20: // SFZ
    case 21: // SFFZ
    case 22: // FZ
    case 24: // PF
    case 25: // SFZP
      return "f";
    case 6:
    case 7: // FFF
    case 11:
    case 12:
    case 13:
      return "ff";
    default:
      return "mf";
  }
}

const CHORD_TEMPLATES: { suffix: string; tones: number[] }[] = [
  { suffix: "7", tones: [0, 4, 7, 10] },
  { suffix: "m7", tones: [0, 3, 7, 10] },
  { suffix: "maj7", tones: [0, 4, 7, 11] },
  { suffix: "", tones: [0, 4, 7] },
  { suffix: "m", tones: [0, 3, 7] },
];

/**
 * Names a chord from the pitch classes in a bar. `notes` are pitch classes (0 = C) with weights, `bass` the
 * lowest one. Tries major, minor, 7, m7 and maj7 on every root and keeps the template that explains the most
 * weight; seventh chords need their 7th to be present. Returns null when no triad is clear.
 */
export function nameChord(notes: { pc: number; weight: number }[], bass?: number, flats = false): string | null {
  const weight = new Map<number, number>();
  for (const n of notes) weight.set(pc(n.pc), (weight.get(pc(n.pc)) ?? 0) + n.weight);
  if (weight.size === 0) return null;
  const total = [...weight.values()].reduce((a, b) => a + b, 0);
  const names = flats ? FLATS : SHARPS;
  let best: { name: string; score: number } | null = null;
  for (const root of weight.keys()) {
    for (const t of CHORD_TEMPLATES) {
      const tones = t.tones.map((x) => (root + x) % 12);
      if (!tones.every((x) => weight.has(x))) continue; // every chord tone must sound
      const inside = tones.reduce((a, x) => a + (weight.get(x) ?? 0), 0);
      // more explained weight wins; then the bass as root; then the simpler chord (fewer tones)
      const score = inside / total + (root === bass ? 0.05 : 0) - t.tones.length * 0.01;
      if (!best || score > best.score) best = { name: names[root] + t.suffix, score };
    }
  }
  if (best && best.score >= 0.6) return best.name;
  if (bass !== undefined && weight.has((bass + 7) % 12)) return names[bass] + "5";
  return null;
}

/** Bar indices in the order they are played: repeats expanded, alternate endings honoured (no D.S./coda jumps). */
export function playOrder(
  bars: readonly { isRepeatStart: boolean; repeatCount: number; alternateEndings: number }[],
): { index: number; iteration: number }[] {
  const out: { index: number; iteration: number }[] = [];
  const limit = bars.length * 8 + 64;
  let start = 0;
  let iteration = 0;
  let jumpedTo = -1;
  let leavingEndings = false;
  let i = 0;
  while (i < bars.length && out.length < limit) {
    const b = bars[i];
    if (b.isRepeatStart && jumpedTo !== i) {
      start = i;
      iteration = 0;
    }
    jumpedTo = -1;
    if (leavingEndings && !b.alternateEndings) {
      leavingEndings = false;
      iteration = 0;
      start = i;
    }
    if (b.alternateEndings && !(b.alternateEndings & (1 << iteration))) {
      if (b.repeatCount > 0) leavingEndings = true;
      i++;
      continue;
    }
    out.push({ index: i, iteration });
    if (b.repeatCount > 0 && iteration < b.repeatCount - 1) {
      iteration++;
      jumpedTo = start;
      i = start;
      continue;
    }
    if (b.repeatCount > 0) {
      iteration = 0;
      start = i + 1;
    }
    i++;
  }
  return out;
}

/* ------------------------------------------------------------ track choice */

export type TrackChoice = { track: Track; staff: Staff; index: number; total: number; guitarTracks: number };

function guitarStaff(track: Track): Staff | null {
  return track.staves.find((s) => !s.isPercussion && s.tuning.length === 6) ?? null;
}

function hasNotes(staff: Staff): boolean {
  return staff.bars.some((b) => b.voices.some((v) => v.beats.some((bt) => bt.notes.length > 0)));
}

/** First 6-string, non-percussion track with notes; prefers names with acoustic, guitar or rhythm. */
export function pickTrack(score: Score, trackIndex?: number): TrackChoice {
  const candidates = score.tracks
    .map((track, index) => ({ track, index, staff: guitarStaff(track) }))
    .filter((c): c is { track: Track; index: number; staff: Staff } => !!c.staff && hasNotes(c.staff));
  if (candidates.length === 0)
    throw new ScoreImportError("This file has no 6-string guitar track with notes, so there's nothing to turn into tab.");
  const base = { total: score.tracks.length, guitarTracks: candidates.length };
  if (trackIndex !== undefined) {
    const c = candidates.find((x) => x.index === trackIndex);
    if (c) return { ...c, ...base };
  }
  const rank = (name: string) =>
    /bass|drum|vocal|voice|piano|key/i.test(name) ? 0 : /acoustic/i.test(name) ? 3 : /guitar|rhythm|gtr/i.test(name) ? 2 : 1;
  const best = candidates.reduce((a, b) => (rank(b.track.name) > rank(a.track.name) ? b : a));
  return { ...best, ...base };
}

/* ------------------------------------------------------------ bar reading */

type BarNote = { slot: number; row: number; fret: number; slide: boolean; bend?: SongNote["bend"] };
type Syllable = { slot: number; texts: string[] };

type BarData = {
  /** Ticks in the bar. */
  slots: number;
  meter: TimeSignature;
  notes: BarNote[];
  /** Chord names from the file's chord markings, by slot. */
  marks: { slot: number; name: string; chord: Chord | null }[];
  syllables: Syllable[];
  dynamics: number[];
  /** Notes per sounding beat, for the category guess. */
  beatSizes: number[];
};

type Counters = { fine: number; grace: number; merged: number; dead: number; bigBends: number };

function readBar(staff: Staff, mb: MasterBar, slideTargets: Set<Note>, counters: Counters): BarData {
  const meter = meterFor(mb.timeSignatureNumerator, mb.timeSignatureDenominator);
  const slots = meterBarTicks(meter);
  const data: BarData = { slots, meter, notes: [], marks: [], syllables: [], dynamics: [], beatSizes: [] };
  const bar = staff.bars[mb.index];
  if (!bar) return data;
  const taken = new Set<string>();
  bar.voices.forEach((voice, vi) => {
    for (const beat of voice.beats) {
      if (beat.graceType !== 0) {
        if (beat.notes.length) counters.grace++;
        continue;
      }
      const exact = beat.displayStart / MIDI_PER_TICK;
      const slot = Math.min(slots - 1, Math.max(0, Math.round(exact)));
      const sounding = beat.notes.filter((n) => !n.isTieDestination && !n.isDead);
      // 8th and 16th triplets, 32nds and 32nd triplets all land on whole ticks; 64ths and quintuplets don't
      if (!Number.isInteger(exact) && sounding.length) counters.fine++;
      if (vi === 0 && beat.lyrics?.some((l) => l && l.trim())) data.syllables.push({ slot, texts: beat.lyrics });
      if (beat.hasChord && beat.chord?.name) data.marks.push({ slot, name: clean(beat.chord.name), chord: beat.chord });
      if (sounding.length) data.beatSizes.push(sounding.length);
      counters.dead += beat.notes.filter((n) => n.isDead).length;
      for (const n of sounding) {
        const row = staff.tuning.length - n.string; // alphaTab string 1 = lowest; our row 0 = high e
        if (row < 0 || row > 5 || n.fret < 0) continue;
        const key = `${slot}:${row}`;
        if (taken.has(key)) {
          counters.merged++;
          continue;
        }
        taken.add(key);
        const slide = n.slideInType !== 0 || slideTargets.has(n);
        const note: BarNote = { slot, row, fret: n.fret, slide };
        const bend = bendFromPoints(n.bendPoints);
        if (bend) {
          note.bend = bend;
          if (Math.max(...(n.bendPoints ?? []).map((p) => p.value)) > 4) counters.bigBends++;
        }
        data.notes.push(note);
        data.dynamics.push(n.dynamics);
      }
    }
  });
  data.notes.sort((a, b) => a.slot - b.slot || a.row - b.row);
  data.marks.sort((a, b) => a.slot - b.slot);
  return data;
}

/* ------------------------------------------------------------ riffs */

/** One stretch of play order that becomes one arrangement pass. */
type Chunk = {
  bars: { index: number; iteration: number; offset: number }[];
  section: string | null;
  total: number;
  /** Every bar of a chunk has this meter: chunks split where the time signature changes. */
  meter: TimeSignature;
  riff?: Riff;
  riffId?: string;
  chordSpans: { name: string; start: number; end: number }[];
};

/**
 * A riff's notes from a chunk's bar notes: sorted by slot then string, each slide starting from the last fret
 * on its string earlier in the riff (0 when there is none). Notes past `total` are dropped (none should be).
 */
export function riffNotes(notes: readonly BarNote[], total: number): SongNote[] {
  const sorted = [...notes].filter((n) => n.slot >= 0 && n.slot < total).sort((a, b) => a.slot - b.slot || a.row - b.row);
  const lastFret: number[] = [];
  const out: SongNote[] = [];
  for (const n of sorted) {
    const note: SongNote = { slot: n.slot, string: n.row, fret: n.fret };
    if (n.slide) note.slide = { from: lastFret[n.row] ?? 0 };
    if (n.bend) note.bend = n.bend;
    lastFret[n.row] = n.fret;
    out.push(note);
  }
  return out;
}

/* ------------------------------------------------------------ conversion */

export type ScoreToSongOptions = {
  source: string;
  importedAt: string;
  instrument?: Instrument;
  trackIndex?: number;
  /** Used as the title when the file has none. */
  fileName?: string;
};

export type ScoreConversion = {
  song: Song;
  warnings: string[];
  track: { index: number; name: string; total: number; guitarTracks: number };
  /** Facts for the read step and the category prompt. */
  info: { bars: number; timeSignature: string; tempo: number; tempoChanges: boolean; capo: number; notesPerBeat: number };
};

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "part";

function keyName(mb: MasterBar | undefined): string | null {
  if (!mb) return null;
  const sig = mb.keySignature as number; // -7..7, flats negative
  const minor = (mb.keySignatureType as number) === 1;
  if (sig === 0 && !minor) return null; // C major is the default when a file sets no key
  const majorPc = pc(sig * 7);
  const tonic = minor ? pc(majorPc + 9) : majorPc;
  return (sig < 0 ? KEY_FLATS : KEY_SHARPS)[tonic] + (minor ? "m" : "");
}

function emptyShape(): ChordShape {
  return { frets: [null, null, null, null, null, null], fingers: [0, 0, 0, 0, 0, 0] };
}

function shapeFromChord(chord: Chord | null): ChordShape | null {
  if (!chord || chord.strings.length !== 6) return null;
  const frets = chord.strings.map((f) => (f < 0 || f > 24 ? null : f));
  if (frets.every((f) => f === null)) return null;
  return { frets, fingers: [0, 0, 0, 0, 0, 0] };
}

function shapeFromNotes(notes: readonly BarNote[]): ChordShape {
  const shape = emptyShape();
  for (let row = 0; row < 6; row++) {
    const counts = new Map<number, number>();
    for (const n of notes) if (n.row === row && n.fret <= 24) counts.set(n.fret, (counts.get(n.fret) ?? 0) + 1);
    let best: number | null = null;
    for (const [f, c] of counts) if (best === null || c > (counts.get(best) ?? 0)) best = f;
    shape.frets[row] = best;
  }
  return shape;
}

/** Converts a parsed score to a song. Throws ScoreImportError when it can't. */
export function convertScore(score: Score, opts: ScoreToSongOptions): ScoreConversion {
  const choice = pickTrack(score, opts.trackIndex);
  const { staff, track } = choice;
  const counters: Counters = { fine: 0, grace: 0, merged: 0, dead: 0, bigBends: 0 };
  const warnings: string[] = [];
  const estimated = new Set<string>(["categories", "difficulty"]);
  const masterBars = score.masterBars;
  if (masterBars.length === 0) throw new ScoreImportError("This file has no bars.");

  const tuningMidi = staff.tuning; // high e first, same order as our rows
  const flats = (masterBars[0].keySignature as number) < 0;

  // slide targets: alphaTab marks shift/legato slides on the note the slide starts from
  const slideTargets = new Set<Note>();
  for (const bar of staff.bars)
    for (const v of bar.voices)
      for (const b of v.beats)
        for (const n of b.notes) if ((n.slideOutType === 1 || n.slideOutType === 2) && n.slideTarget) slideTargets.add(n.slideTarget);

  const barData = masterBars.map((mb) => readBar(staff, mb, slideTargets, counters));
  const odd = masterBars.find((mb) => !UNITS.some((u) => u === mb.timeSignatureDenominator));
  if (odd) {
    const m = meterFor(odd.timeSignatureNumerator, odd.timeSignatureDenominator);
    warnings.push(`${odd.timeSignatureNumerator}/${odd.timeSignatureDenominator} bars were written as ${meterLabel(m)}`);
  }
  const songMeter = barData[0].meter;
  const sameMeter = (a: TimeSignature, b: TimeSignature) => a.beats === b.beats && a.unit === b.unit;

  const order = playOrder(masterBars);
  const fileChords = barData.some((b) => b.marks.length > 0);

  /* --- chunks: split at section markers, repeat jumps and every BARS_PER_RIFF bars --- */
  const chunks: Chunk[] = [];
  let section: string | null = null;
  let prevIndex = -2;
  for (const step of order) {
    const mb = masterBars[step.index];
    const marker = mb.section ? clean(mb.section.text || mb.section.marker) : "";
    const cur = chunks[chunks.length - 1];
    const meter = barData[step.index].meter;
    const startNew =
      !cur || !!mb.section || step.index !== prevIndex + 1 || cur.bars.length >= BARS_PER_RIFF || !sameMeter(cur.meter, meter);
    if (mb.section) section = marker || section || "Section";
    if (startNew) chunks.push({ bars: [], section, total: 0, meter, chordSpans: [] });
    const chunk = chunks[chunks.length - 1];
    chunk.bars.push({ index: step.index, iteration: step.iteration, offset: chunk.total });
    chunk.total += barData[step.index].slots;
    prevIndex = step.index;
  }
  const hasMarkers = chunks.some((c) => c.section !== null);

  /* --- chords per chunk --- */
  const chords: Record<string, ChordShape> = {};
  let generatedNames = false;
  let generatedShapes = false;
  let carried: string | null = null;
  const notesIn = (chunk: Chunk, start: number, end: number) =>
    chunk.bars.flatMap((b) =>
      barData[b.index].notes.map((n) => ({ ...n, slot: n.slot + b.offset })).filter((n) => n.slot >= start && n.slot < end),
    );
  const detect = (barIndex: number): string | null => {
    const notes = barData[barIndex].notes;
    if (!notes.length) return null;
    const midis = notes.map((n) => tuningMidi[n.row] + n.fret); // shape names: capo not included
    const bass = pc(Math.min(...midis));
    return nameChord(midis.map((m) => ({ pc: pc(m), weight: 1 })), bass, flats);
  };
  const shapeSource = new Map<string, Chord | null>();

  for (const chunk of chunks) {
    const spans: { name: string; start: number }[] = [];
    for (const b of chunk.bars) {
      const data = barData[b.index];
      if (fileChords) {
        if (b.offset === 0 && !data.marks.some((m) => m.slot === 0)) {
          const name: string | null = carried ?? detect(b.index);
          if (name) spans.push({ name, start: 0 });
          if (!carried) generatedNames = true;
        }
        for (const m of data.marks) {
          spans.push({ name: m.name, start: b.offset + m.slot });
          if (!shapeSource.has(m.name) || !shapeSource.get(m.name)) shapeSource.set(m.name, m.chord);
          carried = m.name;
        }
      } else {
        const name: string | null = detect(b.index) ?? carried;
        if (name) {
          spans.push({ name, start: b.offset });
          carried = name;
        }
      }
    }
    if (!spans.length || spans[0].start > 0) spans.unshift({ name: carried ?? "N.C.", start: 0 });
    const merged = spans.filter((s, k) => k === 0 || (s.name !== spans[k - 1].name && s.start > spans[k - 1].start));
    // whole bars of one meter, so the riff is always a whole number of its bars
    const total = chunk.total;
    chunk.chordSpans = merged.map((s, k) => ({ name: s.name, start: s.start, end: k + 1 < merged.length ? merged[k + 1].start : total }));
    for (const span of chunk.chordSpans) {
      if (chords[span.name]) continue;
      const fromFile = shapeFromChord(shapeSource.get(span.name) ?? null);
      if (fromFile) chords[span.name] = fromFile;
      else {
        chords[span.name] = span.name === "N.C." ? emptyShape() : shapeFromNotes(notesIn(chunk, span.start, span.end));
        generatedShapes = true;
      }
    }
  }
  if (!fileChords) generatedNames = true;
  const meters = [...new Set(chunks.map((c) => meterLabel(c.meter)))];
  if (meters.length > 1) warnings.push(`The time signature changes (${meters.join(", ")}); parts were split where it changes`);

  /* --- riffs, deduplicated by content --- */
  const riffs: Riff[] = [];
  const byKey = new Map<string, Riff>();
  const usedIds = new Set<string>();
  const baseCount = new Map<string, number>();
  for (const chunk of chunks) {
    const notes = chunk.bars.flatMap((b) => barData[b.index].notes.map((n) => ({ ...n, slot: n.slot + b.offset })));
    const riffNoteList = riffNotes(notes, chunk.total);
    const riffChords = chunk.chordSpans.map((s) => ({ name: s.name, slot: s.start }));
    const key = JSON.stringify([riffNoteList, riffChords, chunk.total, chunk.meter]);
    let riff = byKey.get(key);
    if (!riff) {
      const label = chunk.section ?? (hasMarkers ? "Intro" : "Part");
      const base = slugify(label);
      const n = (baseCount.get(base) ?? 0) + 1;
      baseCount.set(base, n);
      let id = hasMarkers || chunk.section ? (n === 1 ? base : `${base}-${n}`) : `${base}-${n}`;
      while (usedIds.has(id)) id += "x";
      usedIds.add(id);
      const names = chunk.chordSpans.map((s) => s.name).filter((nm, k, a) => k === 0 || nm !== a[k - 1]);
      const display = hasMarkers || chunk.section ? (n === 1 ? label : `${label} ${n}`) : `${label} ${n}`;
      riff = {
        id,
        name: `${display} · ${names.join(" ")}`,
        length: chunk.total,
        ...(sameMeter(chunk.meter, songMeter) ? {} : { timeSignature: chunk.meter }),
        chords: riffChords,
        notes: riffNoteList,
      };
      byKey.set(key, riff);
      riffs.push(riff);
    }
    chunk.riff = riff;
    chunk.riffId = riff.id;
  }

  /* --- arrangement with dynamics --- */
  const allDyn = barData.flatMap((b) => b.dynamics);
  const uniform = allDyn.every((d) => d === allDyn[0]);
  const arrangement: ArrangementEntry[] = chunks.map((chunk) => {
    if (uniform) return { riffId: chunk.riffId!, dynamic: "mf" as Dynamic };
    const counts = new Map<number, number>();
    for (const b of chunk.bars) for (const d of barData[b.index].dynamics) counts.set(d, (counts.get(d) ?? 0) + 1);
    let top: number | undefined;
    for (const [d, c] of counts) if (top === undefined || c > (counts.get(top) ?? 0)) top = d;
    return { riffId: chunk.riffId!, dynamic: mapDynamic(top) };
  });

  /* --- lyric lines --- */
  const chunkSyllables = chunks.map((chunk) =>
    chunk.bars.flatMap((b) =>
      barData[b.index].syllables
        .map((s) => ({ slot: s.slot + b.offset, text: (s.texts[b.iteration] ?? "").trim() }))
        .filter((s) => s.text && s.text !== "-"),
    ),
  );
  const songHasLyrics = chunkSyllables.some((s) => s.length > 0);

  const lineFor = (chunk: Chunk, pass: number, from: number, to: number): Line => {
    const syl = chunkSyllables[pass].filter((s) => s.slot >= from && s.slot < to);
    let lyric = "";
    const at: { slot: number; pos: number }[] = [];
    for (const s of syl) {
      at.push({ slot: s.slot, pos: lyric.length });
      const hyphen = s.text.endsWith("-");
      lyric += hyphen ? s.text.replace(/-+$/, "") : s.text + " ";
    }
    lyric = lyric.trimEnd();
    const lineChords: Line["chords"] = [];
    for (const span of chunk.chordSpans) {
      if (!(span.start < to && span.end > from)) continue;
      const slot = Math.max(span.start, from);
      let pos: number;
      if (lyric) {
        const hit = at.find((a) => a.slot >= slot);
        pos = hit ? hit.pos : lyric.length;
      } else pos = Math.round((slot - from) / TICKS_PER_16TH); // one character per 16th note
      const prev = lineChords[lineChords.length - 1];
      if (prev) pos = Math.max(pos, prev.pos + (lyric ? 1 : prev.name.length + 1));
      lineChords.push({ name: span.name, pos });
    }
    return { chords: lineChords, lyric, riffId: chunk.riffId!, pass, fromSlot: from, toSlot: to };
  };

  const words = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);
  // the import rule: about one bar of the riff's meter per 8 words
  const minSlots = (n: number, chunk: Chunk) => (n > 3 ? meterBarTicks(chunk.meter) * Math.ceil(n / 8) : 0);

  const linesFor = (chunk: Chunk, pass: number): Line[] => {
    if (!chunkSyllables[pass].length) return [lineFor(chunk, pass, 0, chunk.total)];
    // windows of BARS_PER_LINE bars; the last one runs to the riff's end (including padding)
    const cuts: number[] = [];
    chunk.bars.forEach((b, k) => {
      if (k % BARS_PER_LINE === 0) cuts.push(b.offset);
    });
    const windows = cuts.map((c, k) => [c, k + 1 < cuts.length ? cuts[k + 1] : chunk.total] as [number, number]);
    const lines: Line[] = [];
    let k = 0;
    while (k < windows.length) {
      const from = windows[k][0];
      let to = windows[k][1];
      let line = lineFor(chunk, pass, from, to);
      // merge forward while the line is too wordy for its length, or while empty windows follow empty ones
      while (k + 1 < windows.length) {
        const next = lineFor(chunk, pass, windows[k + 1][0], windows[k + 1][1]);
        const tooWordy = to - from < minSlots(words(line.lyric), chunk);
        const bothEmpty = !line.lyric && !next.lyric;
        if (!tooWordy && !bothEmpty) break;
        k++;
        to = windows[k][1];
        line = lineFor(chunk, pass, from, to);
      }
      lines.push(line);
      k++;
    }
    return lines;
  };

  /* --- sections --- */
  const sections: Section[] = [];
  // With markers, one section per marker. Without, sung and instrumental passes are grouped apart, at most
  // PASSES_PER_SECTION passes each, so a long instrumental still gets places to jump to.
  const sung = (pass: number) => chunkSyllables[pass].length > 0;
  let lastKey: string | null = null;
  let inSection = 0;
  chunks.forEach((chunk, pass) => {
    const key = hasMarkers ? `m:${chunk.section ?? "Intro"}` : sung(pass) ? "sung" : "inst";
    const markerStart = hasMarkers && !!masterBars[chunk.bars[0].index].section;
    const full = !hasMarkers && inSection >= PASSES_PER_SECTION;
    if (key !== lastKey || markerStart || full) {
      const name = hasMarkers ? (chunk.section ?? "Intro") : sung(pass) ? "Part" : "Instrumental";
      sections.push({ name, lines: [] });
      lastKey = key;
      inSection = 0;
    }
    inSection++;
    sections[sections.length - 1].lines.push(...linesFor(chunk, pass));
  });
  // number repeated names: "Verse 1", "Verse 2"; plain "Part" groups always get a number
  const nameCount = new Map<string, number>();
  for (const s of sections) nameCount.set(s.name, (nameCount.get(s.name) ?? 0) + 1);
  const seen = new Map<string, number>();
  for (const s of sections) {
    const n = (seen.get(s.name) ?? 0) + 1;
    seen.set(s.name, n);
    if ((nameCount.get(s.name) ?? 0) > 1 || s.name === "Part") s.name = `${s.name} ${n}`;
  }

  /* --- meta --- */
  const capo = Math.max(0, Math.min(12, staff.capo | 0));
  const tempos = masterBars.flatMap((mb) => mb.tempoAutomations.map((a) => a.value));
  const tempo = Math.round(tempos[0] ?? score.tempo ?? 120);
  const bpm = Math.max(30, Math.min(240, tempo || 120));
  const tempoChanges = tempos.some((t) => Math.round(t) !== tempo);
  if (tempoChanges) warnings.push(`The tempo changes during the song; the player uses the first tempo (${bpm} bpm)`);
  if (bpm !== tempo) warnings.push(`The file's tempo (${tempo} bpm) is outside 30–240, so it was set to ${bpm} bpm`);

  let key = keyName(masterBars[0]);
  if (!key) {
    const first = chunks[0]?.chordSpans.find((s) => s.name !== "N.C.")?.name ?? "C";
    const m = /^([A-G][#b]?)(m(?!aj))?/.exec(first);
    const root = m ? SHARPS.indexOf(m[1]) >= 0 ? SHARPS.indexOf(m[1]) : FLATS.indexOf(m[1]) : 0;
    key = (flats ? KEY_FLATS : KEY_SHARPS)[pc(root + capo)] + (m?.[2] ? "m" : "");
    estimated.add("key");
  }
  const tuning = [...tuningMidi].reverse().map((m) => (flats ? FLATS : SHARPS)[pc(m)]);
  const fallbackTitle = (opts.fileName ?? "").replace(/\.[^.]+$/, "").trim();
  const title = clean(score.title) || fallbackTitle || "Untitled";
  if (!clean(score.title)) estimated.add("title");
  const artist = clean(score.artist) || "Unknown artist";
  if (!clean(score.artist)) estimated.add("artist");
  if (generatedNames || generatedShapes) estimated.add("chords");

  const sizes = barData.flatMap((b) => b.beatSizes);
  const notesPerBeat = sizes.length ? sizes.reduce((a, b) => a + b, 0) / sizes.length : 1;
  const categories: Category[] = notesPerBeat >= 2.5 ? ["strumming"] : ["fingerpicking", "arpeggios"];

  /* --- warnings --- */
  const trackName = clean(track.name) || `Track ${choice.index + 1}`;
  if (choice.total > 1) warnings.unshift(`Used track '${trackName}' (${choice.index + 1} of ${choice.total})`);
  if (counters.fine)
    warnings.push(
      `${counters.fine} note${counters.fine === 1 ? "" : "s"} finer than the tick grid (64th notes, quintuplets and the like) ${counters.fine === 1 ? "was" : "were"} moved to the nearest tick (1/24 of a beat)`,
    );
  if (counters.merged) warnings.push(`${counters.merged} note${counters.merged === 1 ? "" : "s"} landing on the same tick as another note on that string were merged`);
  if (counters.bigBends) warnings.push(`${counters.bigBends} bend${counters.bigBends === 1 ? "" : "s"} wider than a whole tone ${counters.bigBends === 1 ? "was" : "were"} written as a whole-tone bend`);
  if (counters.grace) warnings.push(`${counters.grace} grace note${counters.grace === 1 ? " was" : "s were"} left out`);
  if (counters.dead) warnings.push(`Muted (x) notes were left out of the tab`);
  if (generatedNames) warnings.push("Chord names were worked out from the notes in each bar, not read from the file");
  if (generatedShapes) warnings.push("Chord shapes were built from the notes in the tab, not from chord diagrams in the file");
  if (estimated.has("key")) warnings.push(`The file sets no key; ${key} was worked out from the first chord and the capo`);
  if (songHasLyrics) warnings.push("Lyrics were split into lines every two bars; check the line breaks");

  const song: Song = {
    formatVersion: 3,
    meta: {
      title,
      artist,
      instrument: opts.instrument ?? "acoustic",
      categories,
      difficulty: 3,
      tuning,
      capo,
      key,
      bpm,
      timeSignature: songMeter,
      ticksPerBeat: 24,
      source: opts.source,
      importedAt: opts.importedAt,
      estimated: [...estimated],
    },
    chords,
    riffs,
    arrangement,
    sections,
  };

  const checked = validateSong(song, { strict: true });
  if (!checked.ok)
    throw new ScoreImportError(
      `The converted song didn't pass the song checks: ${checked.errors.slice(0, 3).join("; ")}`,
    );

  const mb0 = masterBars[0];
  return {
    song: checked.song,
    warnings,
    track: { index: choice.index, name: trackName, total: choice.total, guitarTracks: choice.guitarTracks },
    info: {
      bars: masterBars.length,
      timeSignature: meters.length > 1 ? meters.join(", ") : `${mb0.timeSignatureNumerator}/${mb0.timeSignatureDenominator}`,
      tempo: bpm,
      tempoChanges,
      capo,
      notesPerBeat,
    },
  };
}

/** Converts a parsed score to a song.json that passes validateSong(song, { strict: true }). */
export function scoreToSong(score: Score, opts: ScoreToSongOptions): Song {
  return convertScore(score, opts).song;
}
