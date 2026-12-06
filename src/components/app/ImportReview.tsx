"use client";

import { useMutation } from "@tanstack/react-query";
import { Info, Loader2, NotebookPen, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Category, Song } from "@/lib/song/schema";
import { fetchJson, fetchOk, HttpError, MESSAGES } from "@/lib/http";
import { ErrorAlert } from "./ErrorAlert";
import { type ImportDraft } from "./import-types";
import {
  CATEGORIES,
  categoryLabel,
  isStandardTuning,
  ordinal,
} from "./song-format";

type ImportReviewProps = {
  jobId: string;
  draft: ImportDraft;
  /** Called after a successful save, before navigating to the song. */
  onSaved?: (slug: string) => void;
  /** Called after the import is discarded on the server. */
  onDiscarded?: () => void;
};

async function saveImport(jobId: string, song: Song): Promise<string> {
  const body = await fetchJson<{ slug?: string }>(
    `/api/import/${encodeURIComponent(jobId)}/save`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ song }),
    },
  );
  if (!body.slug) throw new HttpError(500, "server_error", MESSAGES.server);
  return body.slug;
}

async function discardImport(jobId: string): Promise<void> {
  try {
    await fetchOk(`/api/import/${encodeURIComponent(jobId)}`, {
      method: "DELETE",
    });
  } catch (e) {
    // Already gone is what we wanted.
    if (e instanceof HttpError && (e.status === 404 || e.status === 400))
      return;
    throw e;
  }
}

/** "ultimate-guitar.com" for a URL, otherwise the source text as written. */
function sourceLabel(source: string): string {
  try {
    return new URL(source).hostname.replace(/^www\.|^tabs\./, "");
  } catch {
    return source;
  }
}

/** "mp Study pattern · f Lift, Turn · mf Close" */
function dynamicsSummary(song: Song): ReactNode[] {
  const groups: { dynamic: string; riffs: string[] }[] = [];
  for (const a of song.arrangement) {
    const name = song.riffs.find((r) => r.id === a.riffId)?.name ?? a.riffId;
    const last = groups[groups.length - 1];
    if (last && last.dynamic === a.dynamic) {
      if (!last.riffs.includes(name)) last.riffs.push(name);
    } else groups.push({ dynamic: a.dynamic, riffs: [name] });
  }
  return groups.map((g, i) => (
    <span key={i}>
      {i > 0 && " · "}
      <i className="font-serif">{g.dynamic}</i> {g.riffs.join(", ")}
    </span>
  ));
}

/** What Claude did with the user's notes for Claude. Nothing when there were no notes. */
export function NotesOutcome({ draft }: { draft: ImportDraft }) {
  const notes = draft.notes?.trim();
  if (!notes) return null;
  const applied = draft.notesApplied ?? [];
  const yourNotes = (
    <div className="grid gap-1">
      <span className="text-muted-foreground text-xs font-medium">
        Your notes
      </span>
      <blockquote className="text-muted-foreground border-l-2 pl-3 text-sm whitespace-pre-wrap italic">
        {notes}
      </blockquote>
    </div>
  );

  if (draft.notesIgnored)
    return (
      <Alert>
        <Info aria-hidden />
        <AlertDescription className="text-foreground grid gap-2">
          <p>
            Your notes weren&apos;t used. Guitar Pro and MusicXML files already
            have the exact rhythm, so notes don&apos;t change the music.
          </p>
          {yourNotes}
        </AlertDescription>
      </Alert>
    );

  if (applied.length === 0)
    return (
      <Alert>
        <TriangleAlert aria-hidden />
        <AlertDescription className="text-foreground grid gap-2">
          <p className="font-medium">
            Claude didn&apos;t change anything from your notes
          </p>
          <p className="text-muted-foreground">
            Check the riffs before you save, or discard and import again with
            clearer notes.
          </p>
          {yourNotes}
        </AlertDescription>
      </Alert>
    );

  return (
    <section
      aria-label="Changed because of your notes"
      className="bg-card grid gap-2 rounded-(--radius) border p-3 text-sm"
    >
      <h4 className="flex items-center gap-2 font-medium">
        <NotebookPen aria-hidden className="text-primary size-4" />
        Changed because of your notes
      </h4>
      <ul className="grid list-disc gap-0.5 pl-5">
        {applied.map((a, i) => (
          <li key={i}>{a}</li>
        ))}
      </ul>
      {yourNotes}
    </section>
  );
}

function EstimatedBadge() {
  return (
    <Badge variant="outline" className="ml-1.5 align-middle">
      estimated
    </Badge>
  );
}

export function ImportReview({
  jobId,
  draft,
  onSaved,
  onDiscarded,
}: ImportReviewProps) {
  const router = useRouter();
  const { song, warnings } = draft;
  const { meta } = song;
  const [categories, setCategories] = useState<Category[]>(meta.categories);
  const [difficulty, setDifficulty] = useState(meta.difficulty);

  const estimated = new Set(meta.estimated ?? []);
  const est = (field: string) =>
    estimated.has(field) ? <EstimatedBadge /> : null;

  const save = useMutation({
    mutationFn: async () => {
      return saveImport(jobId, {
        ...song,
        meta: { ...meta, categories, difficulty },
      });
    },
    onSuccess: (slug) => {
      onSaved?.(slug);
      router.push(`/songs/${slug}`);
    },
  });
  const discard = useMutation({
    mutationFn: () => discardImport(jobId),
    onSuccess: () => onDiscarded?.(),
  });
  const busy = save.isPending || discard.isPending;

  const sections = song.sections;
  const lyricLines = sections.reduce(
    (n, s) => n + s.lines.filter((l) => l.lyric.trim()).length,
    0,
  );
  const sectionNames = sections.map((s) => s.name).join(", ");

  return (
    <div className="@container">
      <div className="grid gap-4 @3xl:grid-cols-[1.2fr_1fr]">
        <section
          className="bg-card border-border grid content-start gap-3 rounded-(--radius) border p-4"
          aria-label="What Claude found"
        >
          <div>
            <h3 className="font-display text-lg leading-tight font-bold">
              {meta.title}
              {est("title")}
            </h3>
            <span className="text-muted-foreground font-mono text-xs">
              {meta.artist}
              {est("artist")}
              {meta.source && ` · from ${sourceLabel(meta.source)}`}
              {draft.track && ` · track ${draft.track}`}
            </span>
          </div>
          <dl className="[&_dt]:text-muted-foreground grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
            <dt>Tuning</dt>
            <dd>
              {meta.tuning.join(" ")}
              {isStandardTuning(meta.tuning) && " (standard)"}
              {est("tuning")}
            </dd>
            <dt>Capo</dt>
            <dd>
              {meta.capo > 0
                ? `${ordinal(meta.capo)} fret, sounds in ${meta.key}`
                : `No capo, in ${meta.key}`}
              {est("capo")}
              {est("key")}
            </dd>
            <dt>Tempo</dt>
            <dd>
              {meta.bpm} bpm{est("bpm")}
            </dd>
            <dt>Chords</dt>
            <dd className="flex flex-wrap gap-1">
              {Object.keys(song.chords).map((c) => (
                <Badge key={c} variant="secondary" className="font-mono">
                  {c}
                </Badge>
              ))}
            </dd>
            <dt>Riffs</dt>
            <dd className="min-w-0">
              <ul className="grid gap-0.5">
                {song.riffs.map((r) => (
                  <li key={r.id} className="break-words">
                    {r.name}
                  </li>
                ))}
              </ul>
            </dd>
            <dt>Sections</dt>
            <dd>
              {sections.length} {sections.length === 1 ? "section" : "sections"}
              {sectionNames && `: ${sectionNames}`}
              {lyricLines > 0 && ` · lyrics on ${lyricLines} lines`}
            </dd>
            <dt>Dynamics</dt>
            <dd>{dynamicsSummary(song)}</dd>
          </dl>
        </section>

        <section className="grid content-start gap-4" aria-label="Your edits">
          <div className="grid gap-1.5">
            <span id="review-cats" className="text-sm font-medium">
              Categories
            </span>
            <ToggleGroup
              type="multiple"
              variant="outline"
              size="sm"
              aria-labelledby="review-cats"
              value={categories}
              onValueChange={(v) => setCategories(v as Category[])}
              className="flex-wrap"
            >
              {CATEGORIES.map((c) => (
                <ToggleGroupItem
                  key={c}
                  value={c}
                  className="data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:border-primary rounded-full!"
                >
                  {categoryLabel(c)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            {categories.length === 0 && (
              <p className="text-destructive text-xs">
                Pick at least one category.
              </p>
            )}
          </div>

          <div className="grid gap-1.5">
            <span id="review-diff" className="text-sm font-medium">
              Difficulty
            </span>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              spacing={0}
              aria-labelledby="review-diff"
              value={String(difficulty)}
              onValueChange={(v) => v && setDifficulty(Number(v))}
            >
              {[1, 2, 3, 4, 5].map((d) => (
                <ToggleGroupItem
                  key={d}
                  value={String(d)}
                  aria-label={`Difficulty ${d}`}
                  className="w-9"
                >
                  {d}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>

          {warnings.map((w, i) => (
            <Alert key={i}>
              <TriangleAlert aria-hidden />
              <AlertDescription className="text-foreground">
                {w}
              </AlertDescription>
            </Alert>
          ))}

          <NotesOutcome draft={draft} />

          {save.error && (
            <ErrorAlert
              title="Couldn't save the song"
              message={save.error.message}
              onRetry={
                !(save.error instanceof HttpError) || save.error.retryable
                  ? () => save.mutate()
                  : undefined
              }
              retrying={busy}
            />
          )}
          {discard.error && (
            <ErrorAlert
              title="Couldn't discard the import"
              message={discard.error.message}
              onRetry={() => discard.mutate()}
              retrying={busy}
            />
          )}

          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => discard.mutate()}
              disabled={busy}
            >
              {discard.isPending && (
                <Loader2
                  data-icon="inline-start"
                  className="animate-spin"
                  aria-hidden
                />
              )}
              Discard
            </Button>
            <Button
              onClick={() => save.mutate()}
              disabled={busy || categories.length === 0}
            >
              {save.isPending && (
                <Loader2
                  data-icon="inline-start"
                  className="animate-spin"
                  aria-hidden
                />
              )}
              Save to Library
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
}
