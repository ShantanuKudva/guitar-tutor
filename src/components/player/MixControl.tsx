"use client";

/*
 * Mix: guitar and vocals volume side by side, so the record's singing can sit under the app's guitar.
 * Guitar goes to 150% (the samples are quieter than a produced vocal). Both values are remembered in this browser.
 */

import { useEffect, useSyncExternalStore } from "react";
import { Slider } from "@/components/ui/slider";
import { getGuitarVolume, getVocalsOffsetMs, setGuitarVolume, setVocalsOffsetMs, subscribeGuitarVolume } from "@/lib/audio/engine";

const VOCALS_KEY = "gt-vocals-volume";
const DEFAULT_VOCALS = 0.6;

function readVocals(): number {
  try {
    const v = Number(localStorage.getItem(VOCALS_KEY));
    return Number.isFinite(v) && localStorage.getItem(VOCALS_KEY) !== null ? Math.min(1, Math.max(0, v)) : DEFAULT_VOCALS;
  } catch {
    return DEFAULT_VOCALS;
  }
}

export function MixControl({
  vocalsVolume,
  setVocalsVolume,
  vocalsEnabled,
  bpm,
}: {
  vocalsVolume: number;
  setVocalsVolume: (v: number) => void;
  vocalsEnabled: boolean;
  /** Song tempo, for the one-beat nudge buttons. */
  bpm?: number;
}) {
  const beatMs = bpm ? Math.round(60000 / bpm) : 0;
  const guitar = useSyncExternalStore(subscribeGuitarVolume, getGuitarVolume, () => 1);
  const offset = useSyncExternalStore(subscribeGuitarVolume, getVocalsOffsetMs, () => 0);

  // load the saved vocals level once (the vocals hook owns the value; this only seeds it)
  useEffect(() => {
    setVocalsVolume(readVocals());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onGuitar = (v: number) => setGuitarVolume(v);
  const onVocals = (v: number) => {
    setVocalsVolume(v);
    try {
      localStorage.setItem(VOCALS_KEY, String(v));
    } catch {
      // storage blocked: fine for this page
    }
  };

  return (
    <div role="group" aria-label="Mix" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
      <span className="text-muted-foreground text-[11px] font-semibold tracking-[0.08em] uppercase">Mix</span>
      <label className="inline-flex items-center gap-2">
        <span className="w-12">Guitar</span>
        <Slider
          aria-label="Guitar volume"
          className="w-[120px]"
          min={0}
          max={1.5}
          step={0.05}
          value={[guitar]}
          onValueChange={([v]) => onGuitar(v)}
        />
        <span className="text-muted-foreground w-10 font-mono text-xs tabular-nums">{Math.round(guitar * 100)}%</span>
      </label>
      <label className="inline-flex items-center gap-2">
        <span className="w-12">Vocals</span>
        <Slider
          aria-label="Vocals volume"
          className="w-[120px]"
          min={0}
          max={1}
          step={0.05}
          value={[vocalsVolume]}
          disabled={!vocalsEnabled}
          onValueChange={([v]) => onVocals(v)}
        />
        <span className="text-muted-foreground w-10 font-mono text-xs tabular-nums">{Math.round(vocalsVolume * 100)}%</span>
      </label>
      <label className="inline-flex items-center gap-2" title="If the singing is ahead of the guitar, move this right. Behind, move it left.">
        <span className="w-24">Vocals offset</span>
        <Slider
          aria-label="Vocals offset"
          className="w-[120px]"
          min={-2000}
          max={2000}
          step={10}
          value={[offset]}
          disabled={!vocalsEnabled}
          onValueChange={([v]) => setVocalsOffsetMs(v)}
        />
        <span className="text-muted-foreground w-16 font-mono text-xs tabular-nums">
          {offset > 0 ? "+" : ""}
          {offset} ms
        </span>
      </label>
      {beatMs ? (
        <span className="inline-flex items-center gap-1">
          <button
            type="button"
            className="border-border hover:bg-muted rounded-md border px-2 py-0.5 text-xs disabled:opacity-50"
            disabled={!vocalsEnabled}
            onClick={() => setVocalsOffsetMs(offset - beatMs)}
            title="Move the singing one beat earlier"
          >
            −1 beat
          </button>
          <button
            type="button"
            className="border-border hover:bg-muted rounded-md border px-2 py-0.5 text-xs disabled:opacity-50"
            disabled={!vocalsEnabled}
            onClick={() => setVocalsOffsetMs(offset + beatMs)}
            title="Move the singing one beat later"
          >
            +1 beat
          </button>
          {offset !== 0 ? (
            <button type="button" className="text-muted-foreground px-1 text-xs underline" onClick={() => setVocalsOffsetMs(0)}>
              Reset
            </button>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}
