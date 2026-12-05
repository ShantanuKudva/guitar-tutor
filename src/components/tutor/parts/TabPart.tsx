"use client";

import type { UiToolInputs } from "./types";

const STRING_NAMES = ["e", "B", "G", "D", "A", "E"];

/** Adds "e|" style string names unless the rows already have them. */
export function labelTabRows(rows: string[]): string[] {
  const labelled = rows.every((r) => /^\s*[A-Ga-g][#b]?\s*\|/.test(r));
  if (labelled) return rows;
  return rows.map((r, i) => `${STRING_NAMES[i] ?? " "}|${r.replace(/^\|/, "")}`);
}

export function TabPart({ input }: { input: UiToolInputs["show_tab"] }) {
  return (
    <figure className="grid gap-1.5 rounded-lg border bg-card p-3">
      <figcaption className="text-xs font-medium">{input.title}</figcaption>
      <pre className="overflow-x-auto font-mono text-[12px] leading-[1.45]" aria-label={`Tab: ${input.title}`}>
        {labelTabRows(input.rows).join("\n")}
      </pre>
      {input.caption && <p className="text-xs text-muted-foreground">{input.caption}</p>}
    </figure>
  );
}
