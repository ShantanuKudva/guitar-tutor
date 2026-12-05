"use client";

import { Badge } from "@/components/ui/badge";
import type { UiToolInputs } from "./types";

export function StepsPart({ input }: { input: UiToolInputs["show_steps"] }) {
  return (
    <section className="grid gap-2 rounded-lg border bg-card p-3">
      <h4 className="text-sm font-medium">{input.title}</h4>
      <ol className="grid gap-2">
        {input.steps.map((s, i) => (
          <li key={i} className="grid grid-cols-[20px_1fr] items-start gap-2 text-sm">
            <span className="grid size-5 place-items-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">
              {i + 1}
            </span>
            <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span>{s.text}</span>
              {s.bpm !== undefined && <Badge variant="secondary">{s.bpm} bpm</Badge>}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
