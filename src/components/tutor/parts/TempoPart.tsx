"use client";

import { useState } from "react";
import { Gauge } from "lucide-react";
import { usePlayerControls } from "@/components/player/PlayerContext";
import { Button } from "@/components/ui/button";
import type { UiToolInputs } from "./types";

export function TempoPart({ input }: { input: UiToolInputs["show_tempo"] }) {
  const { setBpm } = usePlayerControls();
  const [applied, setApplied] = useState(false);
  return (
    <section className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 rounded-lg border bg-card p-3">
      <Gauge className="size-5 text-primary" aria-hidden />
      <div>
        <div className="text-lg leading-tight font-semibold tabular-nums">{input.bpm} bpm</div>
        <p className="text-xs text-muted-foreground">{input.reason}</p>
      </div>
      <Button
        size="sm"
        variant={applied ? "secondary" : "default"}
        className="col-start-2 justify-self-start"
        onClick={() => {
          setBpm(input.bpm);
          setApplied(true);
        }}
      >
        {applied ? "Tempo set" : "Set tempo"}
      </Button>
    </section>
  );
}
