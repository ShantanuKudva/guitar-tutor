"use client";

import { Guitar, Search, SearchX, Zap } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Category } from "@/lib/song/schema";
import type { SongEntry } from "@/lib/song/store";
import { BrokenSongCard, SongCard } from "./SongCard";
import { CATEGORIES, categoryLabel } from "./song-format";

type LibraryGridProps = {
  entries: SongEntry[];
  /** Epoch ms for the "New" badge; the server passes its request time so both renders agree. */
  now?: number;
};

const norm = (s: string) =>
  s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function LibraryGrid({ entries, now }: LibraryGridProps) {
  const [nowMs] = useState(() => now ?? Date.now());
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Category[]>([]);
  const [difficulty, setDifficulty] = useState("any");

  const acoustic = useMemo(
    () =>
      entries.filter((e) => !e.song || e.song.meta.instrument === "acoustic"),
    [entries],
  );

  // Only categories some song uses, plus anything still selected.
  const present = useMemo(() => {
    const used = new Set<Category>(selected);
    for (const e of acoustic)
      e.song?.meta.categories.forEach((c) => used.add(c));
    return CATEGORIES.filter((c) => used.has(c));
  }, [acoustic, selected]);

  const terms = norm(query).split(/\s+/).filter(Boolean);
  const filtersActive = selected.length > 0 || difficulty !== "any";

  const visible = acoustic.filter((e) => {
    if (!e.song) {
      // Broken cards only have a name to match on, and no categories or difficulty.
      const name = norm([e.slug, e.hint?.title, e.hint?.artist].join(" "));
      return !filtersActive && terms.every((t) => name.includes(t));
    }
    const { meta } = e.song;
    if (selected.length && !selected.some((c) => meta.categories.includes(c)))
      return false;
    if (difficulty !== "any" && meta.difficulty !== Number(difficulty))
      return false;
    const haystack = norm(
      [
        meta.title,
        meta.artist,
        ...meta.categories,
        ...meta.categories.map(categoryLabel),
      ].join(" "),
    );
    return terms.every((t) => haystack.includes(t));
  });

  const clear = () => {
    setQuery("");
    setSelected([]);
    setDifficulty("any");
  };

  return (
    <Tabs defaultValue="acoustic" className="gap-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <TabsList>
          <TabsTrigger value="acoustic">Acoustic</TabsTrigger>
          <TabsTrigger value="electric">Electric · soon</TabsTrigger>
        </TabsList>
        <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
          <Search
            aria-hidden
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
          />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search songs, artists, techniques"
            aria-label="Search songs"
            className="pl-8"
          />
        </div>
        <Select value={difficulty} onValueChange={setDifficulty}>
          <SelectTrigger aria-label="Difficulty" className="w-[150px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Any difficulty</SelectItem>
            {[1, 2, 3, 4, 5].map((d) => (
              <SelectItem key={d} value={String(d)}>
                Difficulty {d}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <TabsContent value="acoustic" className="grid gap-4">
        {present.length > 0 && (
          <ToggleGroup
            type="multiple"
            variant="outline"
            size="sm"
            aria-label="Categories"
            value={selected}
            onValueChange={(v) => setSelected(v as Category[])}
            className="flex-wrap"
          >
            {present.map((c) => (
              <ToggleGroupItem
                key={c}
                value={c}
                className="data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:border-primary rounded-full!"
              >
                {categoryLabel(c)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}

        {visible.length > 0 ? (
          <div
            className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3"
            aria-label="Songs"
            role="list"
          >
            {visible.map((e) => (
              <div role="listitem" key={e.slug} className="grid">
                {e.song ? (
                  <SongCard slug={e.slug} song={e.song} now={nowMs} />
                ) : (
                  <BrokenSongCard slug={e.slug} hint={e.hint} />
                )}
              </div>
            ))}
          </div>
        ) : acoustic.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Guitar aria-hidden />
              </EmptyMedia>
              <EmptyTitle>No songs yet</EmptyTitle>
              <EmptyDescription>
                Import a tab link, a PDF or a photo of a sheet to get started.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <SearchX aria-hidden />
              </EmptyMedia>
              <EmptyTitle>No songs match</EmptyTitle>
              <EmptyDescription>
                Try a different search, or clear the filters.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button variant="outline" onClick={clear}>
                Clear filters
              </Button>
            </EmptyContent>
          </Empty>
        )}
      </TabsContent>

      <TabsContent value="electric">
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Zap aria-hidden />
            </EmptyMedia>
            <EmptyTitle>Electric guitar is coming later</EmptyTitle>
            <EmptyDescription>
              Guitar Tutor covers acoustic songs for now. Electric tones, bends
              and amp sounds come in a later version.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </TabsContent>
    </Tabs>
  );
}
