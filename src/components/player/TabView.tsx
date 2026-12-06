"use client";

/*
 * Tab strip with chord labels and a cursor (port of drawTab() in catalogue/pages/play.html). The text is
 * drawn from the riff's notes by renderTab() in the riff's meter: each beat at the finest subdivision used
 * in it (16ths, triplets, 32nds), "|" between bars, wider where a two-digit fret or a bend needs it. The
 * cursor covers the current tick's column. Click any column to jump to that tick.
 */

import { useEffect, useMemo, useRef } from "react";
import type { ParsedRiff } from "@/lib/music/tab";
import { renderTab, type RenderedTab } from "@/lib/music/render";
import { STRING_NAMES } from "@/lib/music/notes";
import { cn } from "@/lib/utils";

export type TabViewProps = {
  parsed: ParsedRiff;
  /** Tick of the current event (null = no cursor). */
  activeSlot: number | null;
  /** Also highlight the character before the slot's column (the "/" of a slide). */
  slide?: boolean;
  onSeek?: (slot: number) => void;
  className?: string;
};

const isNoteChar = (ch: string) =>
  (ch >= "0" && ch <= "9") || ch === "x" || ch === "(" || ch === ")" || ch === "b" || ch === "r";

/** Character columns under the cursor for a tick: its column, plus the one before it for a slide. */
export function activeCols(tab: Pick<RenderedTab, "start" | "widths" | "ticks">, tick: number | null, slide = false): Set<number> {
  const out = new Set<number>();
  if (tick == null) return out;
  const k = tab.ticks.indexOf(tick);
  if (k < 0) return out;
  for (let i = 0; i < tab.widths[k]; i++) out.add(tab.start[k] + i);
  if (slide) out.add(tab.start[k] - 1);
  return out;
}

export function TabView({ parsed, activeSlot, slide = false, onSeek, className }: TabViewProps) {
  const box = useRef<HTMLDivElement>(null);
  const tab = useMemo(() => renderTab({ ...parsed.riff, timeSignature: parsed.meter }), [parsed]);
  const on = activeCols(tab, activeSlot, slide);
  const k = activeSlot != null ? tab.ticks.indexOf(activeSlot) : -1;
  const cursorCol = k >= 0 ? tab.start[k] : undefined;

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
