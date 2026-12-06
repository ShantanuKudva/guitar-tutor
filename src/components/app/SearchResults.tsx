"use client";

import { Check, Lock, Plus, Star } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  KIND_LABELS,
  type SearchSong,
  type SearchVersion,
} from "@/lib/search/types";
import { cn } from "@/lib/utils";

const STANDARD_TUNING = /^E\s*A\s*D\s*G\s*B\s*E$/i;
const VISIBLE_VERSIONS = 5;

/** "ver 2", or "Pro" for an official version. */
export function versionSubLabel(v: SearchVersion): string {
  return v.kind === "official" ? "Pro" : `ver ${v.version}`;
}

/** "Tab · ver 2" for the add sheet. */
export function versionLabel(v: SearchVersion): string {
  return `${KIND_LABELS[v.kind]} · ${versionSubLabel(v)}`;
}

function Stars({ rating }: { rating: number }) {
  const filled = Math.round(rating);
  return (
    <span className="inline-flex gap-px" aria-hidden>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          className={cn(
            "size-3.5",
            i <= filled
              ? "fill-amber-500 text-amber-500"
              : "text-border fill-current",
          )}
        />
      ))}
    </span>
  );
}

type VersionRowProps = {
  version: SearchVersion;
  inLibrary: boolean;
  /** The best addable version of the song gets the filled button. */
  primary: boolean;
  onAdd: (v: SearchVersion) => void;
};

export function VersionRow({
  version: v,
  inLibrary,
  primary,
  onAdd,
}: VersionRowProps) {
  const label = KIND_LABELS[v.kind];
  const facts: string[] = [];
  if (v.key) facts.push(`key ${v.key}`);
  if (v.capo) facts.push(`capo ${v.capo}`);
  if (v.tuning && !STANDARD_TUNING.test(v.tuning)) facts.push(v.tuning);
  if (v.part) facts.push(v.part);
  if (v.difficulty) facts.push(v.difficulty);

  return (
    <li
      aria-label={`${label} ${versionSubLabel(v)}`}
      className={cn(
        "grid items-center gap-x-3 gap-y-1.5 px-3.5 py-2.5 sm:grid-cols-[96px_1fr_auto]",
        v.paywalled && "bg-muted/55",
      )}
    >
      <div className="grid gap-px">
        <b
          className={cn(
            "text-[13px] font-semibold",
            v.paywalled && "text-muted-foreground",
          )}
        >
          {label}
        </b>
        <small className="text-muted-foreground text-[11.5px]">
          {versionSubLabel(v)}
        </small>
      </div>
      <div className="text-muted-foreground flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[12.5px]">
        {v.votes > 0 ? (
          <span
            className="inline-flex items-center gap-1.5"
            aria-label={`Rated ${v.rating.toFixed(1)} out of 5 from ${v.votes.toLocaleString("en-US")} votes`}
          >
            <Stars rating={v.rating} />
            <span className="font-mono text-xs">
              {v.rating.toFixed(1)} · {v.votes.toLocaleString("en-US")}{" "}
              {v.votes === 1 ? "vote" : "votes"}
            </span>
          </span>
        ) : (
          <span>Not rated yet</span>
        )}
        {facts.map((f) => (
          <span key={f}>{f}</span>
        ))}
        {v.hasLyrics && (
          <Badge className="bg-primary/15 text-primary hover:bg-primary/15">
            Has lyrics
          </Badge>
        )}
      </div>
      <div className="justify-self-start sm:justify-self-end">
        {inLibrary ? (
          <Badge className="bg-primary/15 text-primary hover:bg-primary/15">
            <Check aria-hidden />
            In library
          </Badge>
        ) : v.paywalled ? (
          <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs">
            <Lock aria-hidden className="size-3.5" />
            Needs an Ultimate Guitar account
          </span>
        ) : (
          <Button
            size="sm"
            variant={primary ? "default" : "outline"}
            onClick={() => onAdd(v)}
            aria-label={`Add ${label} ${versionSubLabel(v)} to library`}
          >
            <Plus data-icon="inline-start" aria-hidden />
            Add to library
          </Button>
        )}
      </div>
    </li>
  );
}

type SongGroupProps = {
  song: SearchSong;
  inLibrary: boolean;
  isVersionInLibrary: (v: SearchVersion) => boolean;
  onAdd: (song: SearchSong, v: SearchVersion) => void;
};

export function SongGroup({
  song,
  inLibrary,
  isVersionInLibrary,
  onAdd,
}: SongGroupProps) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded
    ? song.versions
    : song.versions.slice(0, VISIBLE_VERSIONS);
  const hidden = song.versions.length - shown.length;
  const primaryId = song.versions.find(
    (v) => !v.paywalled && !isVersionInLibrary(v),
  )?.id;
  const name = `${song.title} · ${song.artist}`;

  return (
    <article
      aria-label={name}
      className="bg-card overflow-hidden rounded-(--radius) border"
    >
      <div className="flex flex-wrap items-center gap-2.5 border-b px-3.5 py-3">
        <h3 className="font-display text-base font-bold tracking-[-0.01em]">
          {song.title}{" "}
          <span className="text-muted-foreground font-sans text-sm font-normal">
            · {song.artist}
          </span>
        </h3>
        {inLibrary && (
          <Badge className="bg-primary/15 text-primary hover:bg-primary/15">
            <Check aria-hidden />
            In library
          </Badge>
        )}
      </div>
      <ul className="divide-y" aria-label={`Versions of ${name}`}>
        {shown.map((v) => (
          <VersionRow
            key={v.id}
            version={v}
            inLibrary={isVersionInLibrary(v)}
            primary={v.id === primaryId}
            onAdd={(version) => onAdd(song, version)}
          />
        ))}
      </ul>
      {(hidden > 0 || expanded) && song.versions.length > VISIBLE_VERSIONS && (
        <div className="border-t px-2 py-1.5">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setExpanded((e) => !e)}
          >
            {expanded
              ? "Show fewer versions"
              : `Show ${hidden} more ${hidden === 1 ? "version" : "versions"}`}
          </Button>
        </div>
      )}
    </article>
  );
}
