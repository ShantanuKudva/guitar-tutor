"use client";

import { useQuery } from "@tanstack/react-query";
import { Loader2, Plus, Search, SearchX } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { fetchJson, HttpError } from "@/lib/http";
import type {
  SearchResults,
  SearchSong,
  SearchVersion,
} from "@/lib/search/types";
import { ErrorAlert } from "./ErrorAlert";
import { ImportSheet, type ImportTarget } from "./ImportSheet";
import { SongGroup, versionLabel } from "./SearchResults";

export const SEARCH_DEBOUNCE_MS = 350;
const MIN_QUERY = 2;

/** What the search needs to know about a saved song to mark results "In library". */
export type LibraryRef = { slug: string; source?: string };

/** Link identity for "imported from this exact link": host and path, no query, no trailing slash. */
export function linkKey(url: string): string | null {
  try {
    const u = new URL(url);
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

function searchUg(q: string, signal: AbortSignal): Promise<SearchResults> {
  return fetchJson<SearchResults>(`/api/search?q=${encodeURIComponent(q)}`, {
    signal,
  });
}

function errorCopy(e: Error): { title: string; message: string } {
  if (e instanceof HttpError && e.code === "offline")
    return {
      title: "You're offline",
      message: "Check your connection and try again.",
    };
  if (e instanceof HttpError && e.code === "upstream_failed")
    return {
      title: "Couldn't reach Ultimate Guitar",
      message:
        "The site didn't answer. Try again in a moment, or import a file instead.",
    };
  return { title: "Search didn't work", message: e.message };
}

export function SongSearch({ library }: { library: LibraryRef[] }) {
  const [text, setText] = useState("");
  const [adding, setAdding] = useState<ImportTarget | null>(null);
  const q = useDebounced(text.replace(/\s+/g, " ").trim(), SEARCH_DEBOUNCE_MS);
  const active = q.length >= MIN_QUERY;

  const search = useQuery({
    queryKey: ["ug-search", q.toLowerCase()],
    queryFn: ({ signal }) => searchUg(q, signal),
    enabled: active,
    staleTime: 60 * 60 * 1000,
    retry: false,
  });

  const slugs = useMemo(() => new Set(library.map((l) => l.slug)), [library]);
  const links = useMemo(
    () =>
      new Set(
        library
          .map((l) => (l.source ? linkKey(l.source) : null))
          .filter(Boolean),
      ),
    [library],
  );
  const isVersionInLibrary = (v: SearchVersion) => links.has(linkKey(v.url));

  const add = (song: SearchSong, v: SearchVersion) =>
    setAdding({
      url: v.url,
      title: song.title,
      artist: song.artist,
      label: versionLabel(v),
    });

  const typing = text.trim() !== q && text.trim().length >= MIN_QUERY;
  const loading = active && search.isFetching;

  return (
    <section
      aria-labelledby="find-new-song"
      className="border-primary/35 bg-primary/[0.06] grid min-w-0 gap-3 rounded-[calc(var(--radius)+4px)] border px-4 py-4 sm:px-5"
    >
      <div className="flex min-w-0 items-start gap-3">
        <span className="bg-primary text-primary-foreground grid size-9 shrink-0 place-items-center rounded-[10px]">
          <Plus aria-hidden className="size-[18px]" />
        </span>
        <div className="min-w-0">
          <h2
            id="find-new-song"
            className="font-display text-[19px] leading-tight font-bold tracking-[-0.01em]"
          >
            Find a new song
          </h2>
          <p className="text-muted-foreground text-[13px]">
            Search Ultimate Guitar, pick a version, and Guitar Tutor adds it to
            your library.
          </p>
        </div>
      </div>
      <div className="relative max-w-[620px] min-w-0">
        <Search
          aria-hidden
          className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-[18px] -translate-y-1/2"
        />
        <Input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Song title, for example Wonderwall"
          aria-label="Find a new song"
          className="bg-background dark:bg-background h-11 rounded-(--radius) pr-10 pl-10 text-[15px]"
        />
        {(loading || typing) && (
          <Loader2
            aria-hidden
            className="text-muted-foreground absolute top-1/2 right-3 size-[18px] -translate-y-1/2 animate-spin"
          />
        )}
      </div>

      {active && (
        <div
          className="grid gap-3"
          aria-live="polite"
          aria-busy={loading || undefined}
        >
          {search.isPending && search.isFetching ? (
            <>
              <span className="text-muted-foreground text-[11px] font-semibold tracking-[.08em] uppercase">
                Searching Ultimate Guitar…
              </span>
              <div className="bg-card grid gap-3 rounded-(--radius) border p-3.5">
                <Skeleton className="h-4 w-56" />
                <Skeleton className="h-4 w-3/5" />
                <Skeleton className="h-4 w-1/2" />
              </div>
            </>
          ) : search.error ? (
            <ErrorAlert
              {...errorCopy(search.error)}
              onRetry={() => search.refetch()}
              retryLabel="Try again"
              className="max-w-[640px]"
            />
          ) : search.data && search.data.songs.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <SearchX aria-hidden />
                </EmptyMedia>
                <EmptyTitle>No songs found</EmptyTitle>
                <EmptyDescription>
                  Ultimate Guitar has nothing called &ldquo;{search.data.query}
                  &rdquo; for guitar. Check the spelling, or try fewer words.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : search.data ? (
            <>
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <span className="text-muted-foreground text-[11px] font-semibold tracking-[.08em] uppercase">
                  From Ultimate Guitar · {search.data.songs.length}{" "}
                  {search.data.songs.length === 1 ? "song" : "songs"}
                </span>
                <Button variant="ghost" size="sm" onClick={() => setText("")}>
                  Clear search
                </Button>
              </div>
              <div
                className="grid gap-3"
                role="list"
                aria-label="Search results"
              >
                {search.data.songs.map((song) => (
                  <div role="listitem" key={song.key}>
                    <SongGroup
                      song={song}
                      inLibrary={slugs.has(song.slug)}
                      isVersionInLibrary={isVersionInLibrary}
                      onAdd={add}
                    />
                  </div>
                ))}
              </div>
            </>
          ) : null}
        </div>
      )}

      <ImportSheet target={adding} onClose={() => setAdding(null)} />
    </section>
  );
}
