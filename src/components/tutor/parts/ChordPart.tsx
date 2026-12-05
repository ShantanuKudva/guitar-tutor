"use client";

import { ChordDiagram } from "@/components/player/ChordDiagram";
import type { UiToolInputs } from "./types";

export function ChordPart({ input }: { input: UiToolInputs["show_chord"] }) {
  return (
    <figure className="grid justify-items-start gap-1.5 rounded-lg border bg-card p-3">
      <ChordDiagram
        name={input.name}
        shape={{ frets: input.frets, fingers: input.fingers, barre: input.barre }}
        capo={input.capo}
      />
      {input.caption && <figcaption className="text-xs text-muted-foreground">{input.caption}</figcaption>}
    </figure>
  );
}
