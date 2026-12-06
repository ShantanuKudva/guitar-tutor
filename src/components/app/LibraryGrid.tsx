"use client";

import { Guitar, ListFilter, SearchX, Zap } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { errorMessage } from "@/lib/http";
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
import { Bento } from "@/components/shared/bento";
import { restoreSongRequest, type DeletedSong } from "./DeleteSongMenu";
import { BrokenSongCard, FeaturedSongCard, SongCard } from "./SongCard";
import { CATEGORIES, categoryLabel } from "./song-format";

type LibraryGridProps = {
  entries: SongEntry[];
  /** Epoch ms for the "New" badge; the server passes its request time so both renders agree. */
  now?: number;
  /** A song just deleted from its own page (/?deleted=<trashId>): show the Undo banner for it. */
  deleted?: { trashId: string; title: string };
};

/** How long "Deleted <title>. Undo" stays up. */
export const UNDO_MS = 10_000;

type Notice =
  | { kind: "deleted"; trashId: string; slug?: string; title: string }
  | { kind: "error"; message: string };

const norm = (s: string) =>
  s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function LibraryGrid({ entries, now, deleted }: LibraryGridProps) {
  const router = useRouter();
  const [nowMs] = useState(() => now ?? Date.now());
  // Slugs deleted here, hidden until the server's list catches up (or Undo brings them back).
  const [removed, setRemoved] = useState<ReadonlySet<string>>(() => new Set());
  const [notice, setNotice] = useState<Notice | null>(() =>
    deleted ? { kind: "deleted", ...deleted } : null,
  );
  const [restoring, setRestoring] = useState(false);
  const undoRef = useRef<HTMLButtonElement>(null);
  const focusUndo = useRef(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Category[]>([]);
  const [difficulty, setDifficulty] = useState("any");

  // The ?deleted= banner shows once: drop the param so a reload doesn't bring it back.
  useEffect(() => {
    if (!deleted) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("deleted")) return;
    url.searchParams.delete("deleted");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, [deleted]);

  // The Undo offer lasts UNDO_MS. Errors stay until the next action.
  useEffect(() => {
    if (notice?.kind !== "deleted" || restoring) return;
    const t = setTimeout(() => setNotice(null), UNDO_MS);
    return () => clearTimeout(t);
  }, [notice, restoring]);

  // The deleted card took focus with it; move it to Undo so the keyboard isn't dropped on <body>.
  useEffect(() => {
    if (focusUndo.current && notice?.kind === "deleted")
      undoRef.current?.focus();
    focusUndo.current = false;
  }, [notice]);

  const onDeleted = useCallback(
    ({ trashId, slug, title }: DeletedSong) => {
      setRemoved((prev) => new Set(prev).add(slug));
      focusUndo.current = true;
      setNotice({ kind: "deleted", trashId, slug, title });
      router.refresh();
    },
    [router],
  );

  const undo = async () => {
    if (notice?.kind !== "deleted") return;
    setRestoring(true);
    try {
      const slug = await restoreSongRequest(notice.trashId);
      setRemoved((prev) => {
        const next = new Set(prev);
        next.delete(slug);
        return next;
      });
      setNotice(null);
      router.refresh();
    } catch (e) {
      setNotice({ kind: "error", message: errorMessage(e) });
    } finally {
      setRestoring(false);
    }
  };

  const acoustic = useMemo(
    () =>
      entries.filter(
        (e) =>
          !removed.has(e.slug) &&
          (!e.song || e.song.meta.instrument === "acoustic"),
      ),
    [entries, removed],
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

  // The newest song gets the wide card, but only while nothing is filtered:
  // filtered results stay an even grid in library order.
  const filtering = filtersActive || terms.length > 0;
  const featured = filtering ? undefined : newest(visible);
  const rest = featured ? visible.filter((e) => e !== featured) : visible;

  const clear = () => {
    setQuery("");
    setSelected([]);
    setDifficulty("any");
  };

  const total = acoustic.length;
  const count = filtering
    ? `${visible.length} of ${total} ${total === 1 ? "song" : "songs"}`
    : `${total} ${total === 1 ? "song" : "songs"}`;

  return (
    <section aria-labelledby="your-songs" className="grid gap-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2
          id="your-songs"
          className="font-display text-[19px] leading-tight font-bold tracking-[-0.01em]"
        >
          Your songs
        </h2>
        <span className="text-muted-foreground font-mono text-xs">{count}</span>
      </div>
      {/* Always mounted so screen readers announce what appears in it. */}
      <div role="status" aria-live="polite" className="empty:hidden">
        {notice?.kind === "deleted" ? (
          <div className="bg-muted border-border flex flex-wrap items-center gap-x-3 gap-y-1 rounded-(--radius) border px-3 py-2 text-[13px]">
            <span className="min-w-0 [overflow-wrap:anywhere]">
              Deleted {notice.title}.
            </span>
            <button
              ref={undoRef}
              type="button"
              onClick={undo}
              disabled={restoring}
              className="text-primary focus-visible:ring-ring/50 rounded-sm font-semibold underline underline-offset-3 outline-none focus-visible:ring-[3px] disabled:opacity-60"
            >
              {restoring ? "Restoring…" : "Undo"}
            </button>
          </div>
        ) : notice?.kind === "error" ? (
          <div className="border-destructive/40 text-destructive flex flex-wrap items-center gap-x-3 gap-y-1 rounded-(--radius) border px-3 py-2 text-[13px]">
            <span className="min-w-0">{notice.message}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-foreground focus-visible:ring-ring/50 rounded-sm font-medium underline underline-offset-3 outline-none focus-visible:ring-[3px]"
            >
              Dismiss
            </button>
          </div>
        ) : null}
      </div>
      <Tabs defaultValue="acoustic" className="gap-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <TabsList>
            <TabsTrigger value="acoustic">Acoustic</TabsTrigger>
            <TabsTrigger value="electric">Electric · soon</TabsTrigger>
          </TabsList>
          <div className="relative min-w-0 flex-[1_1_220px] sm:max-w-xs">
            <ListFilter
              aria-hidden
              className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
            />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter your songs"
              aria-label="Filter your songs"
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
            <Bento aria-label="Songs" role="list">
              {featured?.song && (
                <Bento.Item span={8} md={12} role="listitem" data-featured="">
                  <FeaturedSongCard
                    slug={featured.slug}
                    song={featured.song}
                    now={nowMs}
                    onDeleted={onDeleted}
                  />
                </Bento.Item>
              )}
              {rest.map((e) => (
                <Bento.Item span={4} md={6} role="listitem" key={e.slug}>
                  {e.song ? (
                    <SongCard
                      slug={e.slug}
                      song={e.song}
                      now={nowMs}
                      onDeleted={onDeleted}
                    />
                  ) : (
                    <BrokenSongCard
                      slug={e.slug}
                      hint={e.hint}
                      onDeleted={onDeleted}
                    />
                  )}
                </Bento.Item>
              ))}
            </Bento>
          ) : (
            <Bento>
              <Bento.Item>
                {total === 0 ? (
                  <Empty className="border">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <Guitar aria-hidden />
                      </EmptyMedia>
                      <EmptyTitle>No songs yet</EmptyTitle>
                      <EmptyDescription>
                        Find a new song above, or import a tab link, a PDF or a
                        photo of a sheet.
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
                        Try a different filter, or clear the filters.
                      </EmptyDescription>
                    </EmptyHeader>
                    <EmptyContent>
                      <Button variant="outline" onClick={clear}>
                        Clear filters
                      </Button>
                    </EmptyContent>
                  </Empty>
                )}
              </Bento.Item>
            </Bento>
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
                Guitar Tutor covers acoustic songs for now. Electric tones,
                bends and amp sounds come in a later version.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </TabsContent>
      </Tabs>
    </section>
  );
}

/** The most recently imported readable song; the first one wins a tie. */
function newest(entries: SongEntry[]): SongEntry | undefined {
  let best: SongEntry | undefined;
  let bestT = -Infinity;
  for (const e of entries) {
    if (!e.song) continue;
    const t = Date.parse(e.song.meta.importedAt);
    if (Number.isFinite(t) ? t > bestT : best === undefined) {
      best = e;
      bestT = Number.isFinite(t) ? t : bestT;
    }
  }
  return best;
}
