"use client";

import { useQuery } from "@tanstack/react-query";
import { Check, Music } from "lucide-react";
import { useEffect } from "react";
import { MessageText } from "@/components/app/ErrorAlert";
import { Skeleton } from "@/components/ui/skeleton";
import { fetchJson } from "@/lib/http";
import type { Song } from "@/lib/song/schema";
import type { YouTubeResult } from "@/lib/sync/youtube";
import { cn } from "@/lib/utils";

export type VideoSuggestion = YouTubeResult;

/** Accepts youtube.com and youtu.be links (the server checks again). */
export function looksLikeYouTube(url: string): boolean {
  try {
    const h = new URL(url.trim()).hostname.toLowerCase();
    return /(^|\.)youtube\.com$/.test(h) || /(^|\.)youtu\.be$/.test(h);
  } catch {
    return false;
  }
}

/** Length of the song at its own bpm, in seconds (every arrangement pass played once). */
export function songSeconds(song: Song): number {
  const slots = song.arrangement.reduce(
    (n, a) => n + (song.riffs.find((r) => r.id === a.riffId)?.slots.reduce((x, y) => x + y, 0) ?? 0),
    0,
  );
  return Math.round((slots * 60) / song.meta.bpm / 4);
}

export function formatClock(s: number): string {
  if (!s) return "";
  return `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
}

export function searchUrl(artist: string, title: string, seconds?: number): string {
  const sp = new URLSearchParams({ artist, title });
  if (seconds) sp.set("seconds", String(seconds));
  return `/api/youtube/search?${sp}`;
}

type VideoSuggestionsProps = {
  artist: string;
  title: string;
  /** Expected length of the song, seconds; ranks uploads of about that length higher. */
  seconds?: number;
  /** The selected video's URL, or null. */
  selected: string | null;
  onSelect: (url: string | null) => void;
  /** Called once with the results, e.g. to default-select the top one. */
  onResults?: (results: VideoSuggestion[]) => void;
  className?: string;
};

/** Up to three YouTube recordings of the song as selectable cards. Errors read as a quiet note. */
export function VideoSuggestions({ artist, title, seconds, selected, onSelect, onResults, className }: VideoSuggestionsProps) {
  const q = useQuery({
    queryKey: ["youtube-search", artist, title, seconds ?? 0],
    queryFn: async ({ signal }) => {
      const body = await fetchJson<{ results?: VideoSuggestion[] }>(searchUrl(artist, title, seconds), { signal });
      return Array.isArray(body?.results) ? body.results : [];
    },
    enabled: !!title.trim(),
    staleTime: 10 * 60 * 1000,
    retry: false,
  });

  const results = q.data;
  useEffect(() => {
    if (results) onResults?.(results);
    // only when new results arrive
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results]);

  if (q.isPending && q.fetchStatus !== "idle") {
    return (
      <div className={cn("grid gap-2", className)} aria-busy="true" aria-label="Looking for recordings">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-[60px] w-full" />
        ))}
      </div>
    );
  }
  if (q.error) {
    return (
      <p className={cn("text-muted-foreground text-xs", className)}>
        <MessageText text={q.error.message} />
      </p>
    );
  }
  if (!results?.length) {
    return q.isFetched ? (
      <p className={cn("text-muted-foreground text-xs", className)}>No recordings found. Paste a link instead.</p>
    ) : null;
  }

  return (
    <div role="radiogroup" aria-label="Suggested recordings" className={cn("grid gap-2", className)}>
      {results.map((r) => {
        const on = selected === r.url;
        return (
          <button
            key={r.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onSelect(on ? null : r.url)}
            className={cn(
              "bg-background grid grid-cols-[88px_minmax(0,1fr)_20px] items-center gap-3 rounded-md border p-1.5 pr-3 text-left transition-colors",
              on ? "border-primary shadow-[0_0_0_1px_var(--primary)]" : "hover:bg-muted/60",
            )}
          >
            {r.thumbnail ? (
              // eslint-disable-next-line @next/next/no-img-element -- remote YouTube thumbnail, no optimisation needed
              <img src={r.thumbnail} alt="" className="aspect-video w-[88px] rounded-sm object-cover" loading="lazy" />
            ) : (
              <span className="bg-muted text-muted-foreground grid aspect-video w-[88px] place-items-center rounded-sm">
                <Music className="size-4" aria-hidden />
              </span>
            )}
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{r.title}</span>
              <span className="text-muted-foreground block truncate text-xs">
                {[r.channel, formatClock(r.duration), r.official ? "official" : ""].filter(Boolean).join(" · ")}
              </span>
            </span>
            <span
              className={cn(
                "grid size-5 place-items-center rounded-full border",
                on ? "bg-primary border-primary text-primary-foreground" : "border-border",
              )}
              aria-hidden
            >
              {on && <Check className="size-3" strokeWidth={3} />}
            </span>
          </button>
        );
      })}
    </div>
  );
}
