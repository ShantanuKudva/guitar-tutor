import type { SyncLine } from "@/lib/music/sync";

export type LinePos = { sectionIndex: number; lineIndex: number };

/**
 * The line the singer is on at record time `rec`: the sync line with the latest `sung` at or before
 * rec (+50 ms), so a pickup sung over the previous bar highlights with the singing. null when no line
 * with a `sung` time has started yet (the caller falls back to the bar-based line).
 */
export function sungLineAt(lines: readonly SyncLine[], rec: number): LinePos | null {
  let best = -Infinity;
  let out: LinePos | null = null;
  for (const l of lines) {
    if (l.sung === undefined || l.sung > rec + 0.05 || l.sung < best) continue;
    best = l.sung;
    out = { sectionIndex: l.section, lineIndex: l.line };
  }
  return out;
}
