/*
 * Text tab for display, drawn from a riff's notes. One column per 16th-note slot, as wide as its widest
 * cell: a two-digit fret widens its slot's column (other strings get "-" padding), so frets never run
 * together the way they could in v1 tab text. Pure and browser-safe; used by TabView, the tutor's show_tab
 * and the Guitar Pro category prompt. Strings are high e first.
 */
import type { Note } from "@/lib/song/schema";

export type RenderInput = {
  length: number;
  chords?: readonly { name: string; slot: number }[];
  notes: readonly Note[];
};

export type RenderedTab = {
  /** 6 rows, high e first, without string names: "--" lead-in, the slot columns, a closing "|". */
  rows: string[];
  /** Chord names above the rows, each starting at its slot's column. Same width as the rows. */
  chordLine: string;
  /** Characters per row. */
  width: number;
  /** First character column of each slot. */
  start: number[];
  /** Characters in each slot's column (1 or more). */
  widths: number[];
  /** The slot whose column holds character `col` (lead-in → 0, closing bar → last slot). */
  slotAtCol(col: number): number;
};

export const LEAD_IN = 2;

const cellText = (n: Note) => (n.mute ? "x" : n.tie ? `(${n.fret})` : String(n.fret));

export function renderTab({ length, chords = [], notes }: RenderInput): RenderedTab {
  const slots = Math.max(1, length, ...notes.map((n) => n.slot + 1));
  const cells: string[][] = Array.from({ length: 6 }, () => Array<string>(slots).fill(""));
  for (const n of notes) if (n.string >= 0 && n.string < 6) cells[n.string][n.slot] = cellText(n);
  // a slide's "/" sits at the end of the empty column before the note; with no room it goes in the cell
  const slashBefore: boolean[][] = Array.from({ length: 6 }, () => Array<boolean>(slots).fill(false));
  for (const n of notes) {
    if (!n.slide || n.string < 0 || n.string > 5) continue;
    if (n.slot === 0 || !cells[n.string][n.slot - 1]) slashBefore[n.string][n.slot] = true;
    else cells[n.string][n.slot] = "/" + cells[n.string][n.slot];
  }
  const widths = Array.from({ length: slots }, (_, k) => Math.max(1, ...cells.map((row) => row[k].length)));
  const start: number[] = [];
  let at = LEAD_IN;
  for (const w of widths) {
    start.push(at);
    at += w;
  }
  const width = at + 1;
  const rows = cells.map((row, s) => {
    const out = Array<string>(width).fill("-");
    out[width - 1] = "|";
    row.forEach((text, k) => {
      for (let i = 0; i < text.length; i++) out[start[k] + i] = text[i];
      if (slashBefore[s][k]) out[start[k] - 1] = "/";
    });
    return out.join("");
  });

  const chordChars = Array<string>(width).fill(" ");
  for (const c of chords) {
    const col = start[c.slot];
    if (col === undefined) continue;
    for (let i = 0; i < c.name.length && col + i < width; i++) chordChars[col + i] = c.name[i];
  }

  const slotAtCol = (col: number) => {
    if (col < LEAD_IN) return 0;
    let lo = 0;
    for (let k = 0; k < start.length; k++) if (start[k] <= col) lo = k;
    return lo;
  };

  return { rows, chordLine: chordChars.join(""), width, start, widths, slotAtCol };
}
