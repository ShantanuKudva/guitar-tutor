"use client";

import { useMutation } from "@tanstack/react-query";
import { Loader2, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { AUTOSYNC_PARAM } from "@/components/sync/AutoSyncDialog";
import {
  looksLikeYouTube,
  songSeconds,
  VideoSuggestions,
} from "@/components/sync/VideoSuggestions";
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

/** Starts Auto-sync for a saved song. Returns the job id, or null when it couldn't start (the song is saved either way). */
async function startAutoSync(slug: string, url: string): Promise<string | null> {
  try {
    const body = await fetchJson<{ id?: string }>(
      `/api/songs/${encodeURIComponent(slug)}/autosync`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      },
    );
    return body?.id ?? null;
  } catch (e) {
    console.error("[import] couldn't start Auto-sync:", e);
    return null;
  }
}

async function discardImport(jobId: string): Promise<void> {
  try {
    await fetchOk(`/api/import/${encodeURIComponent(jobId)}`, {
      method: "DELETE",
    });
  } catch (e) {
    // Already gone is what we wanted.
    if (e instanceof HttpError && (e.status === 404 || e.status === 400)) return;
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

  // "Recording for timing": a suggested video, a pasted link, or skip (today's behaviour)
  const [recMode, setRecMode] = useState<"suggest" | "paste" | "skip">(
    "suggest",
  );
  const [picked, setPicked] = useState<string | null>(null);
  const [pasted, setPasted] = useState("");
  const recordingUrl =
    recMode === "suggest"
      ? picked
      : recMode === "paste" && looksLikeYouTube(pasted)
        ? pasted.trim()
        : null;

  const save = useMutation({
    mutationFn: async () => {
      const slug = await saveImport(jobId, {
        ...song,
        meta: { ...meta, categories, difficulty },
      });
      const autosync = recordingUrl
        ? await startAutoSync(slug, recordingUrl)
        : null;
      return { slug, autosync };
    },
    onSuccess: ({ slug, autosync }) => {
      onSaved?.(slug);
      router.push(
        autosync
          ? `/songs/${slug}?${AUTOSYNC_PARAM}=${encodeURIComponent(autosync)}`
          : `/songs/${slug}`,
      );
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
    <div className="grid gap-4 md:grid-cols-[1.2fr_1fr]">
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
        <dl className="[&_dt]:text-muted-foreground grid grid-cols-[88px_1fr] gap-x-3 gap-y-2 text-sm">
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
          <dd>{song.riffs.map((r) => r.name).join(" · ")}</dd>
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

        <div className="grid gap-1.5">
          <span id="review-recording" className="text-sm font-medium">
            Recording for timing
          </span>
          <p className="text-muted-foreground text-xs">
            Pick the record so playback can follow its timing. It&apos;s
            analysed on this computer after saving, and you check the result
            before anything changes.
          </p>
          {recMode === "suggest" && (
            <VideoSuggestions
              artist={meta.artist}
              title={meta.title}
              seconds={songSeconds(song)}
              selected={picked}
              onSelect={setPicked}
              onResults={(r) =>
                setPicked((p) => p ?? r.find((x) => x.official)?.url ?? null)
              }
            />
          )}
          {recMode === "paste" && (
            <Input
              type="url"
              inputMode="url"
              aria-labelledby="review-recording"
              placeholder="https://www.youtube.com/watch?v=..."
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
            />
          )}
          {recMode === "paste" && pasted.trim() && !looksLikeYouTube(pasted) && (
            <p className="text-destructive text-xs">
              Paste a youtube.com or youtu.be link.
            </p>
          )}
          {recMode === "skip" && (
            <p className="text-muted-foreground text-xs">
              No recording. The song plays at its own tempo.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {recMode !== "paste" && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setRecMode("paste")}
              >
                Paste another link
              </Button>
            )}
            {recMode !== "suggest" && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setRecMode("suggest")}
              >
                Show suggestions
              </Button>
            )}
            {recMode !== "skip" && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setRecMode("skip")}
              >
                Skip
              </Button>
            )}
          </div>
        </div>

        {warnings.map((w, i) => (
          <Alert key={i}>
            <TriangleAlert aria-hidden />
            <AlertDescription className="text-foreground">{w}</AlertDescription>
          </Alert>
        ))}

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
  );
}
