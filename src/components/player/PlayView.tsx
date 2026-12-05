"use client";

/*
 * The Play view (catalogue/pages/play.html): a sticky stage with the part picker, neck strip, fretboard,
 * tab + now/next chord and the transport, with the synced lyric sheet scrolling beneath.
 * Reads everything from <PlayerProvider>. With a sync (catalogue/pages/sync.html) the "Synced to recording"
 * bar sits under the transport; Auto-sync from YouTube opens its panel under the stage.
 */

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { AutoSyncPanel } from "@/components/sync/AutoSyncPanel";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { STRING_LONG_NAMES } from "@/lib/music/notes";
import { cn } from "@/lib/utils";
import { ChordDiagram } from "./ChordDiagram";
import { LyricSheet } from "./LyricSheet";
import { NeckStrip } from "./NeckStrip";
import { usePlayerContext } from "./PlayerContext";
import { sungLineAt } from "./sungLine";
import { SyncBar } from "./SyncBar";
import { TabView } from "./TabView";
import { Transport } from "./Transport";
import { useVocals } from "./useVocals";

// react-guitar uses Emotion; keep it out of the server render.
const Fretboard = dynamic(() => import("./Fretboard").then((m) => m.Fretboard), {
  ssr: false,
  loading: () => <div className="h-[220px]" aria-hidden />,
});

const DYN_CLASS = "font-serif italic font-bold text-[15px] text-primary ml-1";

function isTyping(t: EventTarget | null) {
  return t instanceof HTMLElement && !!t.closest("input, select, textarea, [contenteditable=true], [role=combobox], [role=listbox]");
}
function isControl(t: EventTarget | null) {
  return t instanceof HTMLElement && !!t.closest("button, a, [role=slider], [role=switch], [role=radio], [role=button], [role=tab]");
}

/** `slug` turns on Auto-sync from YouTube, which needs the song's API routes. */
export function PlayView({ className, slug }: { className?: string; slug?: string }) {
  const p = usePlayerContext();
  const [autoSyncOpen, setAutoSyncOpen] = useState(false);
  const vocals = useVocals(p, { slug });
  const stageRef = useRef<HTMLDivElement>(null);
  const { song, riff, event, capo } = p;
  const keyRef = useRef(p);
  useEffect(() => {
    keyRef.current = p;
  });

  // Keys: Space play/pause, ← → step one note, T tap tempo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      const k = keyRef.current;
      if (e.code === "Space") {
        if (isControl(e.target)) return; // let the focused control handle its own Space
        e.preventDefault();
        k.toggle();
      } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        if (e.target instanceof HTMLElement && e.target.closest("[role=slider], [role=radio], [role=group][data-slot=toggle-group]")) return;
        e.preventDefault();
        if (e.key === "ArrowRight") k.next();
        else k.prev();
      } else if (e.key.toLowerCase() === "t" && !e.repeat) {
        k.tap();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const shape = song.chords[p.chord];
  const w = p.physWindow;
  const winLabel = `real frets ${w.start}–${w.start + w.frets - 1}${capo ? ` · capo on ${capo}` : ""}${
    p.windowMovedByHand ? " · moved by hand" : riff.maxF > 7 ? " · follows the notes" : ""
  }`;
  const fretLabel = event.notes.length
    ? `${STRING_LONG_NAMES[event.notes[0].s]} string · ${event.notes
        .map((n) => (n.f === 0 ? (capo ? `open (capo ${capo})` : "open") : `fret ${n.f + capo}${capo ? ` (tab ${n.f})` : ""}`))
        .join(" + ")}`
    : "";
  const section = p.line ? song.sections[p.line.sectionIndex] : undefined;
  const flats = /^[A-G](b|♭)/.test(song.meta.key) || song.meta.key.includes("♭");
  const allNotes = riff.events.flatMap((e) => e.notes);

  // With a sync that knows when each line is sung, highlight the line the singer is on (pickups included),
  // not the line whose bar is playing. The guitar still follows the bars.
  const clock = p.syncClock();
  const sungLine = clock && p.sync ? sungLineAt(p.sync.lines, clock.rec) : null;

  return (
    <div className={cn("relative", className)}>
      <div ref={stageRef} className="bg-background sticky top-[calc(env(safe-area-inset-top,0px)+var(--gt-band-h,0px))] z-10 border-b pt-3 pb-2.5">
        <div className="bg-card relative grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2.5 rounded-[calc(var(--radius)+2px)] border px-3.5 py-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Select value={p.part} onValueChange={p.setPart}>
              <SelectTrigger aria-label="Part" className="bg-background h-8 text-[13px] font-medium">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="song">Whole song (follows lyrics)</SelectItem>
                {song.riffs.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-muted-foreground font-mono text-xs">{winLabel}</span>
            {fretLabel ? (
              <Badge variant="secondary" data-testid="fret-label">
                {fretLabel}
              </Badge>
            ) : null}
            <span className="flex-1" />
            <span className="text-muted-foreground font-mono text-xs" data-testid="position">
              {p.part === "song" ? `${section?.name ?? ""} · bar ${p.bar}` : riff.riff.name}
              <span className={DYN_CLASS} title="Dynamic">
                {p.dynamic}
              </span>
            </span>
          </div>

          <NeckStrip
            capo={capo}
            window={w}
            all={allNotes}
            notes={event.notes}
            onPick={p.moveWindow}
          />

          <div className="relative overflow-hidden">
            <Fretboard
              capo={capo}
              window={w}
              notes={event.notes}
              shape={shape}
              prev={p.slide ? [] : (p.prevEvent?.notes ?? [])}
              openMidi={p.openMidi}
              flats={flats}
            />
            {p.countBeat !== null ? (
              <div
                data-testid="count-in"
                className="font-display text-primary pointer-events-none absolute inset-0 grid place-items-center bg-[color-mix(in_oklab,var(--card)_70%,transparent)] text-[88px] font-bold"
              >
                {p.countBeat || ""}
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-3 md:grid-cols-[minmax(0,1fr)_auto]">
            <TabView parsed={riff} activeSlot={event.notes.length ? event.slot : null} slide={!!p.slide} onSeek={p.seekSlot} />
            <div className="flex items-center gap-2.5">
              <div className="border-primary grid min-w-[84px] justify-items-center rounded-[calc(var(--radius)-2px)] border px-2 pt-1 pb-0.5 shadow-[0_0_0_1px_var(--primary)]">
                <b className="font-display text-lg leading-tight">{p.chord}</b>
                {shape ? <ChordDiagram name={p.chord} shape={shape} capo={capo} className="w-[70px]" /> : null}
              </div>
              <div className="text-muted-foreground grid justify-items-center text-xs">
                <span>next</span>
                <b className="font-display text-foreground text-base">{p.nextChord}</b>
              </div>
            </div>
          </div>

          <Transport
            player={p}
            onAutoSync={slug ? () => setAutoSyncOpen((v) => !v) : undefined}
            autoSyncOpen={autoSyncOpen}
          />
          {p.sync ? <SyncBar player={p} song={song} vocals={vocals} /> : null}
        </div>
      </div>

      {slug && autoSyncOpen ? (
        <div className="bg-card mt-3 grid gap-2.5 rounded-[calc(var(--radius)+2px)] border px-3.5 py-3" data-testid="autosync-slot">
          <h2 className="font-display text-[17px] font-bold">Auto-sync from YouTube</h2>
          <AutoSyncPanel
            slug={slug}
            song={song}
            onAccepted={(sync, bpm) => {
              p.adoptSync(sync);
              vocals.setOn(true);
              setAutoSyncOpen(false);
              // "Use the record's tempo" changed song.json's bpm; reload so the page uses it
              if (bpm !== undefined) window.location.reload();
            }}
            onDiscarded={() => setAutoSyncOpen(false)}
          />
        </div>
      ) : null}

      <div className="pt-[18px] pb-[50vh]">
        <LyricSheet
          song={song}
          parsed={p.parsed}
          part={p.part}
          pass={p.pass}
          slot={event.slot}
          line={sungLine ?? p.line}
          playing={p.playing}
          onSeek={p.seekLine}
          stageRef={stageRef}
        />
      </div>
    </div>
  );
}

export default PlayView;
