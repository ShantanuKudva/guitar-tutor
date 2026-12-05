import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import type { Song } from "@/lib/song/schema";
import { categoryLabel, headerMetaLine } from "./song-format";

export function SongHeader({ song }: { song: Song }) {
  const { meta } = song;
  return (
    <div className="grid gap-3 pt-[18px]">
      <Link
        href="/"
        className="text-muted-foreground hover:text-foreground inline-flex w-fit items-center gap-1 text-[13px]"
      >
        <ArrowLeft aria-hidden className="size-3.5" />
        Library
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2.5">
        <div className="min-w-0">
          <h1 className="font-display text-[28px] leading-tight font-bold tracking-[-0.02em]">
            {meta.title}
          </h1>
          <div className="text-muted-foreground text-sm">{meta.artist}</div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {meta.categories.map((c) => (
            <Badge key={c} variant="outline">
              {categoryLabel(c)}
            </Badge>
          ))}
          <span className="text-muted-foreground font-mono text-xs">
            {headerMetaLine(meta)}
          </span>
        </div>
      </div>
    </div>
  );
}
