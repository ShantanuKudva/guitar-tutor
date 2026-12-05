"use client";

import { ChordPart } from "./ChordPart";
import { DeclinePart } from "./DeclinePart";
import { FretboardPart } from "./FretboardPart";
import { StepsPart } from "./StepsPart";
import { TabPart } from "./TabPart";
import { TempoPart } from "./TempoPart";
import { TextPart } from "./TextPart";
import type { TutorPart } from "./types";

export function PartView({ part, onAsk, busy }: { part: TutorPart; onAsk: (q: string) => void; busy?: boolean }) {
  switch (part.type) {
    case "text":
      return <TextPart text={part.text} />;
    case "error":
      return <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{part.message}</p>;
    case "ui":
      switch (part.tool) {
        case "show_chord":
          return <ChordPart input={part.input} />;
        case "show_tab":
          return <TabPart input={part.input} />;
        case "show_fretboard":
          return <FretboardPart input={part.input} />;
        case "show_steps":
          return <StepsPart input={part.input} />;
        case "show_tempo":
          return <TempoPart input={part.input} />;
        case "decline":
          return <DeclinePart input={part.input} onAsk={onAsk} disabled={busy} />;
      }
  }
  return null;
}
