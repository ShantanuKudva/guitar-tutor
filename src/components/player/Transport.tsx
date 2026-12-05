"use client";

import { AudioLines, Pause, Play, RotateCcw, SkipBack, SkipForward } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { BPM_MIN, SPEEDS, type PlayerState, type SoundMode } from "./usePlayer";

const SOUNDS: { value: SoundMode; label: string }[] = [
  { value: "both", label: "Both" },
  { value: "notes", label: "Notes" },
  { value: "click", label: "Click only" },
  { value: "off", label: "Mute" },
];

/** Segmented control in the mock's style: muted track, the pressed item lifts. */
export function Seg<T extends string>({
  label,
  value,
  onChange,
  items,
  className,
}: {
  label: string;
  value: T | "";
  onChange: (v: T) => void;
  items: { value: T; label: ReactNode }[];
  className?: string;
}) {
  return (
    <ToggleGroup
      type="single"
      aria-label={label}
      spacing={0}
      value={value}
      onValueChange={(v) => v && onChange(v as T)}
      className={cn("bg-muted gap-0.5 rounded-lg p-[3px]", className)}
    >
      {items.map((it) => (
        <ToggleGroupItem
          key={it.value}
          value={it.value}
          className={cn(
            "text-muted-foreground h-auto min-w-0 rounded-[calc(var(--radius)-3px)]! px-2.5 py-1 text-[13px] font-medium hover:bg-transparent",
            "data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-[0_1px_2px_rgb(0_0_0/0.1)]",
          )}
        >
          {it.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function LabeledSwitch({
  id,
  label,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label htmlFor={id} className="text-muted-foreground inline-flex cursor-pointer items-center gap-2 text-[13px] whitespace-nowrap">
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
      {label}
    </label>
  );
}

export type TransportProps = {
  player: PlayerState;
  /** Opens the Auto-sync panel. No button without it. */
  onAutoSync?: () => void;
  autoSyncOpen?: boolean;
  className?: string;
};

export function Transport({ player: p, onAutoSync, autoSyncOpen, className }: TransportProps) {
  const speed = SPEEDS.find((x) => Math.round(p.songBpm * x) === p.bpm);
  const busy = p.playing || p.waiting;

  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-2", className)}>
      <Button variant="outline" size="icon-lg" aria-label="Previous note" onClick={p.prev}>
        <SkipBack className="fill-current" />
      </Button>
      <Button size="lg" className="min-w-[92px] px-3.5" onClick={p.toggle} aria-label={busy ? "Pause" : "Play"}>
        {busy ? <Pause className="fill-current" /> : <Play className="fill-current" />}
        <span>{p.waiting ? "Loading…" : busy ? "Pause" : "Play"}</span>
      </Button>
      <Button variant="outline" size="icon-lg" aria-label="Next note" onClick={p.next}>
        <SkipForward className="fill-current" />
      </Button>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          title="Tap 4 times on the beat"
          onClick={p.tap}
          className={cn(
            "min-w-[64px]",
            p.tapPulse && "bg-primary text-primary-foreground border-primary hover:bg-primary hover:text-primary-foreground",
          )}
        >
          {p.tapCount > 0 && p.tapCount < 4 ? `Tap ${p.tapCount}/4` : "Tap"}
        </Button>
        <Slider
          aria-label="Tempo"
          className="w-[140px]"
          min={BPM_MIN}
          max={p.bpmMax}
          step={1}
          value={[p.bpm]}
          onValueChange={([v]) => p.setBpm(v)}
        />
        <output aria-live="polite" className="min-w-[62px] font-mono font-semibold" data-testid="bpm">
          {p.bpm} bpm
        </output>
        {p.bpm !== p.songBpm ? (
          <Button variant="ghost" size="sm" onClick={() => p.setBpm(p.songBpm)}>
            <RotateCcw />
            Back to {p.songBpm}
          </Button>
        ) : null}
        <Seg
          label="Speed"
          value={speed === undefined ? "" : String(speed)}
          onChange={(v) => p.setBpm(p.songBpm * Number(v))}
          items={SPEEDS.map((x) => ({ value: String(x), label: `${x}×` }))}
        />
      </div>

      <Seg label="Sound" value={p.sound} onChange={p.setSound} items={SOUNDS} />

      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <span>
              <LabeledSwitch id="gt-natural" label="Natural feel" checked={p.natural} onChange={p.setNatural} />
            </span>
          </TooltipTrigger>
          <TooltipContent>Small human variations in timing, volume and tuning. The click stays exact.</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <LabeledSwitch id="gt-countin" label="Count-in" checked={p.countIn} onChange={p.setCountIn} />
      <LabeledSwitch id="gt-loop" label="Loop" checked={p.loop} onChange={p.setLoop} />

      {onAutoSync ? (
        <Button
          variant="outline"
          size="sm"
          onClick={onAutoSync}
          aria-expanded={autoSyncOpen}
          title="Match the lyric lines to the real recording"
        >
          <AudioLines />
          {p.sync ? "Re-sync from YouTube" : "Auto-sync from YouTube"}
        </Button>
      ) : null}
      {!p.sync && p.syncError ? (
        <span role="alert" className="text-destructive text-xs">
          {p.syncError}
        </span>
      ) : null}

      <div
        className="font-display ml-auto min-w-[76px] text-right text-[22px] leading-none font-bold tabular-nums"
        aria-live="off"
        data-testid="count"
      >
        {p.beat}
        {p.sub}
        <small className="text-muted-foreground mt-[3px] block font-sans text-[11px] font-medium">bar {p.bar}</small>
      </div>

      {p.soundStatus === "loading" ? (
        <span role="status" className="text-muted-foreground basis-full font-mono text-xs">
          Loading guitar sound…
        </span>
      ) : p.soundStatus === "synth" ? (
        <span role="status" className="text-muted-foreground basis-full font-mono text-xs">
          Guitar samples unavailable; using the built-in synth.
        </span>
      ) : null}
    </div>
  );
}
