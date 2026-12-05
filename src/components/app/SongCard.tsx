import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Song } from "@/lib/song/schema";
import type { SongHint } from "@/lib/song/store";
import { ImportDialog } from "./ImportDialog";
import { brokenSongTitle, cardMetaLine, categoryLabel, isNew, sourceUrl } from "./song-format";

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

export function SongCard({ slug, song, now }: SongCardProps) {
  const { meta } = song;
  return (
    <Link
      href={`/songs/${slug}`}
      className="bg-card border-border hover:border-primary focus-visible:border-primary focus-visible:ring-ring/50 grid gap-2 rounded-(--radius) border px-4 py-3.5 transition-colors outline-none focus-visible:ring-[3px]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display truncate text-base font-bold tracking-[-0.01em]">
            {meta.title}
          </h3>
          <div className="text-muted-foreground truncate text-[13px]">
            {meta.artist}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {isNew(meta, now) && <Badge>New</Badge>}
          <DifficultyBars value={meta.difficulty} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {meta.categories.map((c) => (
          <Badge key={c} variant="secondary">
            {categoryLabel(c)}
          </Badge>
        ))}
        <span className="text-muted-foreground font-mono text-xs">
          {cardMetaLine(meta)}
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
      className="border-destructive/40 bg-card grid content-start gap-1.5 rounded-(--radius) border border-dashed px-4 py-3.5"
    >
      <div className="flex min-w-0 items-center gap-2">
        <TriangleAlert aria-hidden className="text-destructive size-4 shrink-0" />
        <h3 className="font-display truncate text-base font-bold tracking-[-0.01em]">
          {title}
        </h3>
      </div>
      <p className="text-muted-foreground text-[13px]">
        This song couldn&apos;t be opened. Import it again from the same link
        to fix it.
      </p>
      <ImportDialog
        defaultUrl={sourceUrl(hint?.source)}
        trigger={
          <Button variant="outline" size="sm" className="mt-1 justify-self-start">
            Import again
          </Button>
        }
      />
    </div>
  );
}
