"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { PlayView } from "@/components/player/PlayView";
import { RhythmFixPanel } from "@/components/rhythm/RhythmFixPanel";
import { StructureFitPanel } from "@/components/structure/StructureFitPanel";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Song } from "@/lib/song/schema";
import { cn } from "@/lib/utils";
import { ChordsMap } from "./ChordsMap";
import { LessonView } from "./LessonView";

type SongTabsProps = {
  slug: string;
  song: Song;
  /** lesson.md, or null when the song has none yet. */
  lesson: string | null;
  /** Rendered at the end of the tabs row, e.g. the TutorSheet trigger. */
  tutor?: ReactNode;
};

/**
 * The tabs row (with the tutor button) is a pinned band. Once it pins, it also shows the song title on
 * one line. Its height is published as --gt-band-h so the Play view's stage pins right under it.
 */
export function SongTabs({ slug, song, lesson, tutor }: SongTabsProps) {
  const sentinel = useRef<HTMLDivElement>(null);
  const band = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(false);
  const [bandH, setBandH] = useState(0);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setPinned(!e.isIntersecting && e.boundingClientRect.top < 0));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const el = band.current;
    if (!el) return;
    const read = () => setBandH(el.offsetHeight);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <Tabs defaultValue="play" className="gap-0" style={{ "--gt-band-h": `${bandH}px` } as CSSProperties}>
      <div ref={sentinel} aria-hidden className="h-0" />
      <div
        ref={band}
        data-pinned={pinned || undefined}
        className={cn(
          "border-border bg-background sticky top-[env(safe-area-inset-top,0px)] z-20 flex flex-wrap items-center gap-x-2.5 gap-y-2 border-b motion-safe:transition-[padding]",
          pinned ? "py-2" : "py-3",
        )}
      >
        {pinned ? (
          <span className="font-display min-w-0 shrink truncate text-base font-bold max-sm:basis-full">{song.meta.title}</span>
        ) : null}
        <TabsList aria-label="Song views" className="shrink-0">
          <TabsTrigger value="play">Play</TabsTrigger>
          <TabsTrigger value="lesson">Lesson</TabsTrigger>
          <TabsTrigger value="chords">Chords &amp; map</TabsTrigger>
        </TabsList>
        <span className="flex-1" />
        <div className="shrink-0">{tutor}</div>
      </div>
      {/* Kept mounted so switching tabs doesn't tear down the player. */}
      <TabsContent value="play" forceMount className="pt-4 data-[state=inactive]:hidden">
        <PlayView slug={slug} />
      </TabsContent>
      <TabsContent value="lesson" className="pt-5">
        <LessonView slug={slug} initialLesson={lesson} />
      </TabsContent>
      <TabsContent value="chords" className="pt-5">
        <StructureFitPanel slug={slug} className="mb-4 max-w-[760px]" />
        <RhythmFixPanel slug={slug} className="mb-6 max-w-[760px]" />
        <ChordsMap song={song} />
      </TabsContent>
    </Tabs>
  );
}
