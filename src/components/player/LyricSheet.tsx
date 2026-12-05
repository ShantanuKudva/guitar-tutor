"use client";

/*
 * Synced lyric sheet under the sticky stage. Each line shows its chords over its words; the current line
 * is highlighted, its current chord's words go bold, past lines fade, and the sheet scrolls to keep the
 * current line in view while playing. Lines with no lyric show their chords only.
 */

import { useEffect, useRef, type RefObject } from "react";
import type { Line, Song } from "@/lib/song/schema";
import type { ParsedRiff } from "@/lib/music/tab";
import type { LineRef } from "@/lib/music/timeline";
import { cn } from "@/lib/utils";

export type LyricSheetProps = {
  song: Song;
  parsed: Record<string, ParsedRiff>;
  /** "song" or the riff id being practised. */
  part: string;
  pass: number;
  slot: number;
  line: LineRef | null;
  playing: boolean;
  onSeek: (line: Line) => void;
  /** The sticky stage, so auto-scroll keeps the line below it. */
  stageRef?: RefObject<HTMLElement | null>;
  className?: string;
};

/** Split a lyric at its chord positions: [{chord, text}], with a chord-less lead-in if the first chord is late. */
export function lineSegments(line: Line): { chord: string | null; text: string; k: number }[] {
  const chords = [...line.chords].sort((a, b) => a.pos - b.pos);
  const out: { chord: string | null; text: string; k: number }[] = [];
  const lyric = line.lyric;
  if (!chords.length) return [{ chord: null, text: lyric, k: -1 }];
  if (chords[0].pos > 0 && lyric) out.push({ chord: null, text: lyric.slice(0, chords[0].pos), k: -1 });
  chords.forEach((c, k) => {
    const end = k < chords.length - 1 ? chords[k + 1].pos : lyric.length;
    out.push({ chord: c.name, text: lyric ? lyric.slice(c.pos, Math.max(c.pos, end)) : "", k });
  });
  return out;
}

/** Index (into the line's chords) of the chord playing at `slot`, by matching the riff's chord segments. */
export function currentChordIndex(line: Line, riff: ParsedRiff | undefined, slot: number): number {
  if (!riff) return -1;
  const inLine = riff.segments.filter((s) => s.startSlot >= line.fromSlot && s.startSlot < line.toSlot);
  let k = -1;
  inLine.forEach((s, i) => {
    if (s.startSlot <= slot) k = i;
  });
  if (k < 0 && slot >= line.fromSlot) k = 0;
  return Math.min(k, line.chords.length - 1);
}

const DYN_CLASS = "font-serif italic font-bold text-[15px] normal-case tracking-normal text-primary ml-1";

export function LyricSheet({ song, parsed, part, pass, slot, line, playing, onSeek, stageRef, className }: LyricSheetProps) {
  const curRef = useRef<HTMLDivElement | null>(null);
  const lineKey = line ? `${line.sectionIndex}:${line.lineIndex}` : "";

  useEffect(() => {
    const el = curRef.current;
    if (!el || !playing) return;
    // Everything pinned above the sheet (the song band and the stage) ends at the stage's bottom edge.
    const covered = Math.max(0, stageRef?.current?.getBoundingClientRect().bottom ?? 0);
    const y = el.getBoundingClientRect().top - covered - 40;
    if (y < 0 || y > window.innerHeight - covered - 160) {
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      window.scrollBy({ top: y - 20, behavior: reduce ? "auto" : "smooth" });
    }
  }, [lineKey, playing, stageRef]);

  if (part !== "song") {
    const riff = parsed[part];
    return (
      <div className={cn("grid gap-1", className)}>
        <div className="text-muted-foreground text-[11px] font-semibold tracking-[0.08em] uppercase">
          {riff?.riff.name ?? part}
        </div>
        <p className="text-muted-foreground text-xs">Practising one part on a loop. Pick “Whole song” to follow the lyrics.</p>
      </div>
    );
  }

  const cur = line ? song.sections[line.sectionIndex]?.lines[line.lineIndex] : undefined;

  return (
    <div className={cn("grid gap-1", className)}>
      {song.sections.map((sec, si) => {
        const dyn = sec.lines[0] ? song.arrangement[sec.lines[0].pass]?.dynamic : undefined;
        return (
          <section key={si} className="mt-3.5 first:mt-0">
            <div className="text-muted-foreground text-[11px] font-semibold tracking-[0.08em] uppercase">
              {sec.name}
              {dyn ? <span className={DYN_CLASS}>{dyn}</span> : null}
            </div>
            {sec.lines.map((L, li) => {
              const isCur = L === cur;
              const past = L.pass < pass || (L.pass === pass && !!cur && L.toSlot <= cur.fromSlot);
              const k = isCur ? currentChordIndex(L, parsed[L.riffId], slot) : -1;
              const segs = lineSegments(L);
              const hasWords = L.lyric.trim().length > 0;
              return (
                <div
                  key={li}
                  ref={isCur ? curRef : undefined}
                  role="button"
                  tabIndex={0}
                  aria-current={isCur ? "true" : undefined}
                  data-current={isCur || undefined}
                  data-past={past || undefined}
                  onClick={() => onSeek(L)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") onSeek(L);
                  }}
                  className={cn(
                    "hover:bg-muted grid cursor-pointer gap-0.5 rounded-lg border border-transparent px-3 py-2 motion-safe:transition-colors",
                    isCur && "bg-highlight hover:bg-highlight border-[color-mix(in_oklab,var(--primary)_35%,transparent)]",
                    past && !isCur && "opacity-55",
                  )}
                >
                  <div className="flex flex-wrap items-end">
                    {segs.map((sg, i) => {
                      const on = isCur && sg.k === k && sg.k >= 0;
                      return (
                        <div key={i} className={cn("grid flex-none gap-1", hasWords ? "pr-0" : "pr-[18px]")}>
                          <span
                            className={cn(
                              "text-primary min-h-[1.3em] justify-self-start font-mono text-sm font-semibold",
                              on && "bg-primary text-primary-foreground rounded px-1.5",
                            )}
                          >
                            {sg.chord ?? " "}
                          </span>
                          {hasWords ? (
                            <span className={cn("whitespace-pre", on ? "text-foreground font-semibold" : "text-foreground/85")}>
                              {sg.text || " "}
                            </span>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                  {!hasWords ? (
                    <div className="text-muted-foreground text-xs">{parsed[L.riffId]?.riff.name ?? L.riffId}</div>
                  ) : null}
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
