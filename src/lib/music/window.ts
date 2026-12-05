import type { ParsedRiff, TabNote } from "./tab";

/** A range of frets on the board: `start` is the first fret shown (1 = show the nut), `frets` how many. */
export type FretWindow = { start: number; frets: number };

/** Highest fret the follow-the-notes window may reach. */
export const NECK_FRETS = 15;

/**
 * Which TAB frets the big fretboard shows (port of fitWindow() in catalogue/pages/play.html).
 * - riff fits in frets 0–6: start 1, frets max(5, maxF)
 * - riff spans ≤ 7 frets higher up: just that span (one fret of room below)
 * - otherwise: a 6-fret window that stays at `prevStart` while the current notes fit and jumps
 *   to one fret below the lowest note when they don't
 * `notes` is the current event's notes (null = no current event: aim at minF).
 */
export function fitWindow(parsed: ParsedRiff, notes: readonly TabNote[] | null | undefined, prevStart: number): FretWindow {
  const { minF, maxF } = parsed;
  if (maxF <= 6) return { start: 1, frets: Math.max(5, maxF) };
  const span = maxF - (minF > 2 ? minF : 1) + 1;
  if (span <= 7) return { start: Math.max(1, minF - 1), frets: Math.min(7, span + 1) };

  const frets = 6;
  const fs = (notes ? notes.map((n) => n.f) : [minF]).filter((f) => f > 0);
  if (!fs.length) return { start: prevStart, frets };
  const lo = Math.min(...fs);
  const hi = Math.max(...fs);
  if (lo < prevStart || hi > prevStart + frets - 1)
    return { start: Math.max(1, Math.min(NECK_FRETS - frets + 1, lo - 1)), frets };
  return { start: prevStart, frets };
}

/**
 * Convert a TAB-fret window to REAL frets for drawing (port of physWin() in play.html).
 * A window at the nut stays at the nut and grows by the capo; otherwise it shifts up by the capo.
 */
export function toPhysical(win: FretWindow, capo: number): FretWindow {
  return win.start === 1 ? { start: 1, frets: win.frets + capo } : { start: win.start + capo, frets: win.frets };
}
