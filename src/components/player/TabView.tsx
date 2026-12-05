"use client";

/*
 * Tab strip with chord labels and a cursor (port of drawTab() in catalogue/pages/play.html). The text is
 * drawn from the riff's notes by renderTab(): one column per 16th-note slot, wider where a two-digit fret
 * needs it. The cursor covers the current slot's column. Click any column to jump to that slot.
 */

import { useEffect, useMemo, useRef } from "react";
import type { ParsedRiff } from "@/lib/music/tab";
import { renderTab } from "@/lib/music/render";
import { STRING_NAMES } from "@/lib/music/notes";
import { cn } from "@/lib/utils";

export type TabViewProps = {
  parsed: ParsedRiff;
  /** Slot of the current event (null = no cursor). */
  activeSlot: number | null;
  /** Also highlight the character before the slot's column (the "/" of a slide). */
  slide?: boolean;
  onSeek?: (slot: number) => void;
  className?: string;
};

const isNoteChar = (ch: string) => (ch >= "0" && ch <= "9") || ch === "x" || ch === "(" || ch === ")";

/** Character columns under the cursor for a slot: its column, plus the one before it for a slide. */
export function activeCols(start: readonly number[], widths: readonly number[], slot: number | null, slide = false): Set<number> {
  const out = new Set<number>();
  if (slot == null || start[slot] === undefined) return out;
  for (let i = 0; i < widths[slot]; i++) out.add(start[slot] + i);
  if (slide) out.add(start[slot] - 1);
  return out;
}

export function TabView({ parsed, activeSlot, slide = false, onSeek, className }: TabViewProps) {
  const box = useRef<HTMLDivElement>(null);
  const tab = useMemo(() => renderTab(parsed.riff), [parsed]);
  const on = activeCols(tab.start, tab.widths, activeSlot, slide);
  const cursorCol = activeSlot != null ? tab.start[activeSlot] : undefined;

  // Keep the cursor in view (horizontal scroll only).
  useEffect(() => {
    const el = box.current;
    if (!el || cursorCol == null) return;
    const cell = el.querySelector<HTMLElement>(`[data-string="0"] [data-col="${cursorCol}"]`);
    if (!cell) return;
    const l = cell.offsetLeft;
    const w = el.clientWidth;
    if (l < el.scrollLeft + 20 || l > el.scrollLeft + w - 40) el.scrollLeft = l - w / 3;
  }, [cursorCol, tab]);

  const cell = (ch: string, c: number, kind: "chord" | "row") => {
    const active = on.has(c);
    const note = kind === "row" && isNoteChar(ch);
    return (
      <span
        key={c}
        data-col={c}
        data-slot={tab.slotAtCol(c)}
        data-active={active || undefined}
        className={cn(
          "inline-block w-[1ch]",
          kind === "chord" && ch.trim() && "text-primary font-semibold",
          note && "text-foreground font-semibold",
          active && "bg-highlight",
          active && note && "rounded-[2px] bg-[var(--fb-note)] text-[var(--fb-note-ink)]",
        )}
      >
        {ch}
      </span>
    );
  };

  return (
    <div
      ref={box}
      role="group"
      aria-label="Tab; click a column to jump"
      className={cn(
        "text-muted-foreground cursor-pointer overflow-x-auto font-mono text-[12.5px] leading-[1.3] whitespace-pre [scrollbar-width:thin]",
        className,
      )}
      onClick={(e) => {
        const s = (e.target as HTMLElement).closest<HTMLElement>("[data-slot]")?.dataset.slot;
        if (s !== undefined) onSeek?.(Number(s));
      }}
    >
      <span className="block">
        {"  "}
        {[...tab.chordLine].map((ch, c) => cell(ch, c, "chord"))}
      </span>
      {tab.rows.map((row, s) => (
        <span key={s} className="block" data-string={s}>
          {`${STRING_NAMES[s] ?? ""}|`}
          {[...row].map((ch, c) => cell(ch, c, "row"))}
        </span>
      ))}
    </div>
  );
}
