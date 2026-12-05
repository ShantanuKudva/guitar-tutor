"use client";

import { renderTab } from "@/lib/music/render";
import type { UiToolInputs } from "./types";

const STRING_NAMES = ["e", "B", "G", "D", "A", "E"];

/** Adds "e|" style string names unless the rows already have them. */
export function labelTabRows(rows: string[]): string[] {
  const labelled = rows.every((r) => /^\s*[A-Ga-g][#b]?\s*\|/.test(r));
  if (labelled) return rows;
  return rows.map((r, i) => `${STRING_NAMES[i] ?? " "}|${r.replace(/^\|/, "")}`);
}

/** The text to show: rows drawn from the notes (with chord names above), or the rows Claude wrote. */
export function tabLines(input: UiToolInputs["show_tab"]): string[] {
  const notes = [...(input.notes ?? [])].sort((a, b) => a.slot - b.slot || a.string - b.string);
  if (notes.length) {
    const last = Math.max(...notes.map((n) => n.slot)) + 1;
    const length = Math.max(input.length ?? 0, Math.ceil(last / 4) * 4);
    const tab = renderTab({ length, chords: input.chords ?? [], notes });
    const lines = labelTabRows(tab.rows);
    return input.chords?.length ? [`  ${tab.chordLine}`.trimEnd(), ...lines] : lines;
  }
  return labelTabRows(input.rows ?? []);
}

export function TabPart({ input }: { input: UiToolInputs["show_tab"] }) {
  return (
    <figure className="grid gap-1.5 rounded-lg border bg-card p-3">
      <figcaption className="text-xs font-medium">{input.title}</figcaption>
      <pre className="overflow-x-auto font-mono text-[12px] leading-[1.45]" aria-label={`Tab: ${input.title}`}>
        {tabLines(input).join("\n")}
      </pre>
      {input.caption && <p className="text-xs text-muted-foreground">{input.caption}</p>}
    </figure>
  );
}
