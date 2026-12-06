/*
 * Text tab for display, drawn from a riff's notes. Pure and browser-safe; used by TabView, the tutor's
 * show_tab and the Guitar Pro category prompt. Strings are high e first.
 *
 * Columns: each beat gets the finest subdivision used inside it (columnStep in meter.ts): a straight beat
 * has four 16th-note columns, a beat of 8th triplets three, a beat of 16th triplets six, a beat of 32nds
 * eight. So the text stays readable without one column per tick. A column is as wide as its widest cell:
 * a two-digit fret or a bend widens it and the other strings get "-" padding, so frets never run together.
 * Bars are separated by "|". Cells: "7", "x" (muted), "(7)" (tie), "/7" (slide), "7b" (bend), "7b(9)" (a
 * whole-tone bend from 7, sounding like fret 9), "7br" (bend and release).
 */
import type { Note } from "@/lib/song/schema";
import { FOUR_FOUR, barTicks, columnStep, unitTicks, type TimeSignature } from "./meter";

export type RenderInput = {
  /** Riff length in ticks (24 per quarter note). */
  length: number;
  chords?: readonly { name: string; slot: number }[];
  notes: readonly Note[];
  /** The riff's meter: sets the bar lines and the beat used to choose column density. Default 4/4. */
  timeSignature?: TimeSignature;
};

export type RenderedTab = {
  /** 6 rows, high e first, without string names: "--" lead-in, the columns with "|" between bars, a closing "|". */
  rows: string[];
  /** Chord names above the rows, each starting at its tick's column. Same width as the rows. */
  chordLine: string;
  /** Characters per row. */
  width: number;
  /** The tick each column stands for, in order. */
  ticks: number[];
  /** First character of each column. */
  start: number[];
  /** Characters in each column (1 or more). */
  widths: number[];
  /** Index of the column for a tick: the last column at or before it (0 for anything earlier). */
  columnOf(tick: number): number;
  /** The tick whose column holds character `col` (lead-in → 0, a bar line → the next bar, closing bar → last column). */
  slotAtCol(col: number): number;
};

export const LEAD_IN = 2;

/** The text of one tab cell. */
export function cellText(n: Pick<Note, "fret" | "mute" | "tie" | "bend">): string {
  if (n.mute) return "x";
  if (n.tie) return `(${n.fret})`;
  if (n.bend) {
    const target = n.fret + n.bend.amount;
    return `${n.fret}b${Number.isInteger(n.bend.amount) ? `(${target})` : ""}${n.bend.release ? "r" : ""}`;
  }
  return String(n.fret);
}

/** Column ticks: per bar, per beat, at the beat's columnStep. `barStart` marks the first column of each bar. */
function layoutColumns(length: number, ts: TimeSignature, onsets: ReadonlySet<number>): { tick: number; barStart: boolean }[] {
  const bar = barTicks(ts);
  const beat = unitTicks(ts);
  const out: { tick: number; barStart: boolean }[] = [];
  for (let b = 0; b < length; b += bar) {
    for (let t = b; t < Math.min(b + bar, length); t += beat) {
      const len = Math.min(beat, b + bar - t, length - t);
      const offsets: number[] = [];
      for (const o of onsets) if (o >= t && o < t + len) offsets.push(o - t);
      const step = columnStep(offsets, len);
      for (let k = 0; k < len; k += step) out.push({ tick: t + k, barStart: t + k === b });
    }
  }
  return out;
}

export function renderTab({ length, chords = [], notes, timeSignature = FOUR_FOUR }: RenderInput): RenderedTab {
  const beat = unitTicks(timeSignature);
  const lastNote = Math.max(0, ...notes.map((n) => n.slot + 1));
  const total = Math.max(1, length, Math.ceil(lastNote / beat) * beat);
  const onsets = new Set<number>([...notes.map((n) => n.slot), ...chords.map((c) => c.slot)]);
  const cols = layoutColumns(total, timeSignature, onsets);
  const index = new Map(cols.map((c, k) => [c.tick, k]));

  const cells: string[][] = Array.from({ length: 6 }, () => Array<string>(cols.length).fill(""));
  for (const n of notes) {
    const k = index.get(n.slot);
    if (k !== undefined && n.string >= 0 && n.string < 6) cells[n.string][k] = cellText(n);
  }
  // a slide's "/" sits at the end of the empty column before the note (same bar); otherwise it goes in the cell
  const slashBefore: boolean[][] = Array.from({ length: 6 }, () => Array<boolean>(cols.length).fill(false));
  for (const n of notes) {
    const k = index.get(n.slot);
    if (!n.slide || k === undefined || n.string < 0 || n.string > 5) continue;
    if (k === 0 || (!cols[k].barStart && !cells[n.string][k - 1])) slashBefore[n.string][k] = true;
    else cells[n.string][k] = "/" + cells[n.string][k];
  }
  const widths = cols.map((_, k) => Math.max(1, ...cells.map((row) => row[k].length)));
  const start: number[] = [];
  const barCols: number[] = [];
  let at = LEAD_IN;
  cols.forEach((c, k) => {
    if (k > 0 && c.barStart) barCols.push(at++);
    start.push(at);
    at += widths[k];
  });
  const width = at + 1;
  const rows = cells.map((row, s) => {
    const out = Array<string>(width).fill("-");
    out[width - 1] = "|";
    for (const b of barCols) out[b] = "|";
    row.forEach((text, k) => {
      for (let i = 0; i < text.length; i++) out[start[k] + i] = text[i];
      if (slashBefore[s][k]) out[start[k] - 1] = "/";
    });
    return out.join("");
  });

  const chordChars = Array<string>(width).fill(" ");
  for (const c of chords) {
    const k = index.get(c.slot);
    if (k === undefined) continue;
    const col = start[k];
    for (let i = 0; i < c.name.length && col + i < width; i++) chordChars[col + i] = c.name[i];
  }

  const ticks = cols.map((c) => c.tick);
  const columnOf = (tick: number) => {
    let lo = 0;
    for (let k = 0; k < ticks.length; k++) if (ticks[k] <= tick) lo = k;
    return lo;
  };
  const slotAtCol = (col: number) => {
    if (col < LEAD_IN) return 0;
    let lo = 0;
    for (let k = 0; k < start.length; k++) if (start[k] <= col) lo = k;
    // a bar line belongs to the bar after it
    if (barCols.includes(col) && lo + 1 < ticks.length) return ticks[lo + 1];
    return ticks[lo] ?? 0;
  };

  return { rows, chordLine: chordChars.join(""), width, ticks, start, widths, columnOf, slotAtCol };
}
