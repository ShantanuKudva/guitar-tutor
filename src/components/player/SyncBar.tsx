"use client";

/*
 * The "Synced to recording" bar under the transport (catalogue/pages/sync.html), shown once a song has a
 * sync.json. Syncs are made by Auto-sync from YouTube (src/components/sync/AutoSyncPanel.tsx).
 */

import { AudioLines } from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { MixControl } from "./MixControl";
import { Switch } from "@/components/ui/switch";
import { buildSyncTiming, recordTime } from "@/lib/music/sync";
import type { Song } from "@/lib/song/schema";
import type { PlayerState } from "./usePlayer";
import type { VocalsState } from "./useVocals";

/** 83.4 → "1:23" */
export function formatLength(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function SyncBar({ player: p, song, vocals }: { player: PlayerState; song: Song; vocals?: VocalsState }) {
  const sync = p.sync;
  const info = useMemo(() => {
    if (!sync) return null;
    const t = buildSyncTiming(song, sync);
    return { lead: recordTime(t, 0), length: recordTime(t, t.total) };
  }, [song, sync]);
  if (!sync || !info) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-dashed pt-2.5" data-testid="sync-bar">
      <span className="bg-highlight text-foreground inline-flex items-center gap-1.5 rounded-[calc(var(--radius)-4px)] px-[9px] py-0.5 text-xs font-semibold">
        <AudioLines className="text-primary size-3.5" aria-hidden />
        Synced to recording
      </span>
      <span className="text-muted-foreground font-mono text-xs">
        {sync.lines.length} lines · {formatLength(info.length)} · lead-in {info.lead.toFixed(1)} s
      </span>
      <label htmlFor="gt-follow" className="text-muted-foreground inline-flex cursor-pointer items-center gap-2 text-[13px] whitespace-nowrap">
        <Switch id="gt-follow" checked={p.followSync} onCheckedChange={p.setFollowSync} />
        Follow recording timing
      </label>
      {vocals?.available ? (
        <span className="inline-flex items-center gap-2" data-testid="vocals">
          <label
            htmlFor="gt-vocals"
            className="text-muted-foreground inline-flex cursor-pointer items-center gap-2 text-[13px] whitespace-nowrap"
            title={p.followSync ? "The record's singing, played along with the guitar" : "Vocals need Follow recording timing"}
          >
            <Switch id="gt-vocals" checked={vocals.on && p.followSync} disabled={!p.followSync} onCheckedChange={vocals.setOn} />
            Vocals
          </label>
        </span>
      ) : null}
      {vocals?.available ? (
        <MixControl
          vocalsVolume={vocals.volume}
          setVocalsVolume={vocals.setVolume}
          vocalsEnabled={vocals.on && p.followSync}
          bpm={song.meta.bpm}
        />
      ) : null}
      {p.syncSaving ? <span className="text-muted-foreground text-xs">Saving…</span> : null}
      {p.syncError ? (
        <span role="alert" className="text-destructive text-xs">
          {p.syncError}
        </span>
      ) : null}
      <span className="flex-1" />
      <Button variant="ghost" size="sm" onClick={p.clearSync}>
        Clear sync
      </Button>
    </div>
  );
}
