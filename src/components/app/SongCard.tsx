import { ArrowRight, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Song } from "@/lib/song/schema";
import type { SongHint } from "@/lib/song/store";
import { ImportDialog } from "./ImportDialog";
import { brokenSongTitle, cardMetaLine, categoryLabel, isNew, ordinal, sourceUrl } from "./song-format";

export function DifficultyBars({
  value,
  className,
}: {
  value: number;
  className?: string;
}) {
  return (
    <span
      role="img"
      aria-label={`Difficulty ${value} of 5`}
      title={`Difficulty ${value} of 5`}
      className={cn("inline-flex shrink-0 gap-[3px]", className)}
    >
      {[1, 2, 3, 4, 5].map((i) => (
        <i
          key={i}
          className={cn(
            "h-3.5 w-1.5 rounded-[2px]",
            i <= value ? "bg-primary" : "bg-border",
          )}
        />
      ))}
    </span>
  );
}

type SongCardProps = {
  slug: string;
  song: Song;
  /** Epoch ms used for the "New" badge. */
  now: number;
};

const cardLink =
  "bg-card border-border hover:border-primary focus-visible:border-primary focus-visible:ring-ring/50 flex h-full min-w-0 flex-col rounded-(--radius) border transition-colors outline-none focus-visible:ring-[3px]";

// Titles wrap to two lines and break long words; nothing in a card has a fixed width.
const cardTitle = "font-display line-clamp-2 font-bold tracking-[-0.01em] [overflow-wrap:anywhere]";

function CategoryBadges({ song }: { song: Song }) {
  if (song.meta.categories.length === 0) return null;
  return (
    <div className="flex min-w-0 flex-wrap gap-1.5">
      {song.meta.categories.map((c) => (
        <Badge key={c} variant="secondary">
          {categoryLabel(c)}
        </Badge>
      ))}
    </div>
  );
}

export function SongCard({ slug, song, now }: SongCardProps) {
  const { meta } = song;
  return (
    <Link href={`/songs/${slug}`} className={cn(cardLink, "gap-2 px-4 py-3.5")}>
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className={cn(cardTitle, "text-base")}>{meta.title}</h3>
          <div className="text-muted-foreground truncate text-[13px]">
            {meta.artist}
          </div>
        </div>
        {isNew(meta, now) && <Badge className="shrink-0">New</Badge>}
      </div>
      <CategoryBadges song={song} />
      <div className="mt-auto flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 pt-1">
        <span className="text-muted-foreground font-mono text-xs">
          {cardMetaLine(meta)}
        </span>
        <DifficultyBars value={meta.difficulty} />
      </div>
    </Link>
  );
}

/** "5 Dec 2026". Fixed locale and UTC so the server and client render the same text. */
export function importedDate(iso: string): string | null {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(t);
}

/** The newest song, shown wider with its key, capo, tempo and import date spelled out. */
export function FeaturedSongCard({ slug, song, now }: SongCardProps) {
  const { meta } = song;
  const imported = importedDate(meta.importedAt);
  const facts: [string, string][] = [
    ["Key", meta.key],
    ["Capo", meta.capo > 0 ? `${ordinal(meta.capo)} fret` : "none"],
    ["Tempo", `${meta.bpm} bpm`],
    ...(imported ? ([["Imported", imported]] as [string, string][]) : []),
  ];
  return (
    <Link
      href={`/songs/${slug}`}
      className={cn(
        cardLink,
        "from-primary/[0.07] to-card gap-3 bg-linear-to-b px-5 py-4.5",
      )}
    >
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-muted-foreground mb-1 text-[11px] font-semibold tracking-[.08em] uppercase">
            Newest in your library
          </div>
          <h3 className={cn(cardTitle, "text-[22px] leading-tight")}>
            {meta.title}
          </h3>
          <div className="text-muted-foreground truncate text-[13px]">
            {meta.artist}
          </div>
        </div>
        {isNew(meta, now) && <Badge className="shrink-0">New</Badge>}
      </div>
      <CategoryBadges song={song} />
      <dl className="m-0 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(96px,1fr))] gap-x-4 gap-y-2.5">
        {facts.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-muted-foreground text-[11px] font-semibold tracking-[.06em] uppercase">
              {k}
            </dt>
            <dd className="m-0 truncate font-mono text-[15px] font-semibold">
              {v}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-auto flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 pt-1">
        <span className="inline-flex items-center gap-2">
          <DifficultyBars value={meta.difficulty} />
          <span aria-hidden className="text-muted-foreground font-mono text-xs">
            Difficulty {meta.difficulty} of 5
          </span>
        </span>
        <span className="text-primary inline-flex items-center gap-1.5 text-[13px] font-semibold">
          Open song
          <ArrowRight aria-hidden className="size-[15px]" />
        </span>
      </div>
    </Link>
  );
}

/** A saved song that couldn't be read. Not a link: there is nothing to open. The technical cause is logged on the server. */
export function BrokenSongCard({ slug, hint }: { slug: string; hint?: SongHint }) {
  const title = brokenSongTitle(slug, hint);
  return (
    <div
      role="group"
      aria-label={`${title} couldn't be opened`}
      className="border-destructive/40 bg-card flex h-full min-w-0 flex-col gap-1.5 rounded-(--radius) border border-dashed px-4 py-3.5"
    >
      <div className="flex min-w-0 items-start gap-2">
        <TriangleAlert aria-hidden className="text-destructive mt-1 size-4 shrink-0" />
        <h3 className="font-display line-clamp-2 text-base font-bold tracking-[-0.01em] [overflow-wrap:anywhere]">
          {title}
        </h3>
      </div>
      <p className="text-muted-foreground text-[13px]">
        This song couldn&apos;t be opened. Import it again from the same link
        to fix it.
      </p>
      <div className="mt-auto pt-1">
        <ImportDialog
          defaultUrl={sourceUrl(hint?.source)}
          trigger={
            <Button variant="outline" size="sm">
              Import again
            </Button>
          }
        />
      </div>
    </div>
  );
}
