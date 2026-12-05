"use client";

import { ShieldQuestion } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { UiToolInputs } from "./types";

export function DeclinePart({
  input,
  onAsk,
  disabled,
}: {
  input: UiToolInputs["decline"];
  onAsk?: (question: string) => void;
  disabled?: boolean;
}) {
  return (
    <Alert>
      <ShieldQuestion aria-hidden />
      <AlertTitle>I can only help with guitar and this song</AlertTitle>
      <AlertDescription className="grid gap-2">
        <p>{input.reason}</p>
        {input.suggestions.length > 0 && (
          <div className="flex flex-wrap gap-1.5" aria-label="Try asking">
            {input.suggestions.map((s) => (
              <button
                key={s}
                type="button"
                disabled={disabled}
                onClick={() => onAsk?.(s)}
                className="rounded-full border bg-background px-2.5 py-1 text-left text-xs text-foreground hover:bg-muted disabled:opacity-50"
              >
                {s}
              </button>
            ))}
          </div>
        )}
      </AlertDescription>
    </Alert>
  );
}
