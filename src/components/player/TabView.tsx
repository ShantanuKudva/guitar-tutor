"use client";

/*
 * Tab strip with chord labels and a cursor column (port of drawTab() in catalogue/pages/play.html).
 * Click any column to jump there.
 */

import { useEffect, useRef } from "react";
import type { ParsedRiff } from "@/lib/music/tab";
import { STRING_NAMES } from "@/lib/music/notes";
import { cn } from "@/lib/utils";

export type TabViewProps = {
  parsed: ParsedRiff;
  /** Column of the current event (null = no cursor). */
  activeCol: number | null;
  /** Also highlight the column before (the "/" of a slide). */
  slide?: boolean;
  onSeek?: (col: number) => void;
  className?: string;
};

const isDigit = (ch: string) => ch >= "0" && ch <= "9";

/** Whether a column is under the cursor. */
export function isActiveCol(col: number, activeCol: number | null, slide = false) {
  return activeCol != null && (col === activeCol || (slide && col === activeCol - 1));
}

export function TabView({ parsed, activeCol, slide = false, onSeek, className }: TabViewProps) {
  const box = useRef<HTMLDivElement>(null);
  const { riff, width } = parsed;
  const chordLine = Array.from({ length: width }, () => " ");
  riff.chords.forEach(({ name, col }) => {
    for (let i = 0; i < name.length && col + i < width; i++) chordLine[col + i] = name[i];
  });

  // Keep the cursor in view (horizontal scroll only).
  useEffect(() => {
    const el = box.current;
    if (!el || activeCol == null) return;
    const cell = el.querySelector<HTMLElement>(`[data-string="0"] [data-col="${activeCol}"]`);
    if (!cell) return;
    const l = cell.offsetLeft;
    const w = el.clientWidth;
    if (l < el.scrollLeft + 20 || l > el.scrollLeft + w - 40) el.scrollLeft = l - w / 3;
  }, [activeCol, parsed]);

  const cell = (ch: string, c: number, kind: "chord" | "row") => {
    const on = isActiveCol(c, activeCol, slide);
    const note = kind === "row" && isDigit(ch);
    return (
      <span
        key={c}
        data-col={c}
        data-active={on || undefined}
        className={cn(
          "inline-block w-[1ch]",
          kind === "chord" && ch.trim() && "text-primary font-semibold",
          note && "text-foreground font-semibold",
          on && "bg-highlight",
          on && note && "rounded-[2px] bg-[var(--fb-note)] text-[var(--fb-note-ink)]",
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
        const c = (e.target as HTMLElement).closest<HTMLElement>("[data-col]")?.dataset.col;
        if (c !== undefined) onSeek?.(Number(c));
      }}
    >
      <span className="block">
        {"  "}
        {chordLine.map((ch, c) => cell(ch, c, "chord"))}
      </span>
      {riff.rows.map((row, s) => (
        <span key={s} className="block" data-string={s}>
          {`${STRING_NAMES[s] ?? ""}|`}
          {[...row].map((ch, c) => cell(ch, c, "row"))}
        </span>
      ))}
    </div>
  );
}
