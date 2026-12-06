"use client";

import { useId } from "react";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MAX_NOTES_CHARS } from "@/lib/import/notes";
import { cn } from "@/lib/utils";

export const NOTES_PLACEHOLDER =
  "What you hear on the record, e.g. the verse riff is in triplets, the bridge is in 6/8, bends on the B string in the outro";

type NotesFieldProps = {
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
  className?: string;
};

/** The optional "Notes for Claude" box, shared by the import dialog, the search add flow and retry. */
export function NotesField({
  value,
  onChange,
  autoFocus,
  className,
}: NotesFieldProps) {
  const id = useId();
  return (
    <div className={cn("grid gap-1.5", className)}>
      <Label htmlFor={id}>
        Notes for Claude{" "}
        <span className="text-muted-foreground font-normal">(optional)</span>
      </Label>
      <Textarea
        id={id}
        value={value}
        maxLength={MAX_NOTES_CHARS}
        placeholder={NOTES_PLACEHOLDER}
        autoFocus={autoFocus}
        aria-describedby={`${id}-hint`}
        className="max-h-48 min-h-20"
        onChange={(e) => onChange(e.target.value)}
      />
      <div
        id={`${id}-hint`}
        className="text-muted-foreground flex justify-between gap-2 text-xs"
      >
        <span>Claude uses these over the tab&apos;s spacing.</span>
        <span className="font-mono tabular-nums">
          {value.length} / {MAX_NOTES_CHARS}
        </span>
      </div>
    </div>
  );
}
