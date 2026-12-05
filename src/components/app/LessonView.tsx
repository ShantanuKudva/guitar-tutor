"use client";

import { useMutation } from "@tanstack/react-query";
import { BookOpen, Loader2, RefreshCw } from "lucide-react";
import { useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { fetchJson, HttpError, MESSAGES } from "@/lib/http";
import { ErrorAlert, splitHeadline } from "./ErrorAlert";

async function regenerateLesson(slug: string): Promise<string> {
  const body = await fetchJson<{ lesson?: string }>(
    `/api/songs/${encodeURIComponent(slug)}/lesson`,
    { method: "POST" },
  );
  if (typeof body.lesson !== "string")
    throw new HttpError(500, "server_error", MESSAGES.server);
  return body.lesson;
}

// react-markdown passes the hast `node` along; keep it off the DOM.
function omitNode<P extends { node?: unknown }>(props: P): Omit<P, "node"> {
  const rest = { ...props };
  delete rest.node;
  return rest;
}

// No typography plugin is installed, so the markdown gets its styles here.
const mdComponents: Components = {
  h1: (p) => (
    <h2
      className="font-display mt-6 mb-2 text-2xl font-bold tracking-tight first:mt-0"
      {...omitNode(p)}
    />
  ),
  h2: (p) => (
    <h3
      className="font-display mt-6 mb-2 text-xl font-bold tracking-tight first:mt-0"
      {...omitNode(p)}
    />
  ),
  h3: (p) => (
    <h4
      className="font-display mt-5 mb-1.5 text-base font-bold first:mt-0"
      {...omitNode(p)}
    />
  ),
  h4: (p) => (
    <h5
      className="mt-4 mb-1 text-sm font-semibold first:mt-0"
      {...omitNode(p)}
    />
  ),
  p: (p) => <p className="my-2.5 leading-relaxed" {...omitNode(p)} />,
  ul: (p) => (
    <ul className="my-2.5 list-disc space-y-1 pl-5" {...omitNode(p)} />
  ),
  ol: (p) => (
    <ol className="my-2.5 list-decimal space-y-1 pl-5" {...omitNode(p)} />
  ),
  li: (p) => <li className="leading-relaxed" {...omitNode(p)} />,
  a: (p) => (
    <a
      className="text-primary underline underline-offset-4"
      target="_blank"
      rel="noreferrer"
      {...omitNode(p)}
    />
  ),
  blockquote: (p) => (
    <blockquote
      className="border-primary text-muted-foreground my-3 border-l-2 pl-3"
      {...omitNode(p)}
    />
  ),
  code: (p) => (
    <code
      className="bg-muted rounded px-1 py-0.5 font-mono text-[0.85em]"
      {...omitNode(p)}
    />
  ),
  pre: (p) => (
    <pre
      className="bg-muted my-3 overflow-x-auto rounded-md p-3 font-mono text-xs [&_code]:bg-transparent [&_code]:p-0"
      {...omitNode(p)}
    />
  ),
  hr: (p) => <hr className="border-border my-5" {...omitNode(p)} />,
  table: (p) => (
    <div className="my-3 overflow-x-auto">
      <table className="w-full border-collapse text-sm" {...omitNode(p)} />
    </div>
  ),
  th: (p) => (
    <th
      className="border-border border-b px-2 py-1.5 text-left font-semibold"
      {...omitNode(p)}
    />
  ),
  td: (p) => (
    <td
      className="border-border border-b px-2 py-1.5 align-top"
      {...omitNode(p)}
    />
  ),
};

export function LessonMarkdown({ markdown }: { markdown: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>
      {markdown}
    </ReactMarkdown>
  );
}

type LessonViewProps = {
  slug: string;
  initialLesson: string | null;
};

export function LessonView({ slug, initialLesson }: LessonViewProps) {
  const [lesson, setLesson] = useState(initialLesson);
  const write = useMutation({
    mutationFn: () => regenerateLesson(slug),
    onSuccess: setLesson,
  });

  const error = write.error && (
    <ErrorAlert
      {...splitHeadline(write.error.message, "Couldn't write the lesson")}
      onRetry={
        !(write.error instanceof HttpError) || write.error.retryable
          ? () => write.mutate()
          : undefined
      }
      retrying={write.isPending}
    />
  );

  if (!lesson?.trim()) {
    return (
      <div className="grid max-w-[760px] gap-3">
        {error}
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BookOpen aria-hidden />
            </EmptyMedia>
            <EmptyTitle>No lesson yet</EmptyTitle>
            <EmptyDescription>
              Claude can write one from this song: the techniques it uses, a
              section-by-section breakdown and a practice plan with tempo steps.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => write.mutate()} disabled={write.isPending}>
              {write.isPending ? (
                <Loader2
                  data-icon="inline-start"
                  className="animate-spin"
                  aria-hidden
                />
              ) : null}
              {write.isPending ? "Writing the lesson…" : "Write a lesson"}
            </Button>
          </EmptyContent>
        </Empty>
      </div>
    );
  }

  return (
    <div className="grid max-w-[760px] gap-3">
      <div className="flex items-center justify-end">
        <Button
          variant="outline"
          size="sm"
          onClick={() => write.mutate()}
          disabled={write.isPending}
        >
          {write.isPending ? (
            <Loader2
              data-icon="inline-start"
              className="animate-spin"
              aria-hidden
            />
          ) : (
            <RefreshCw data-icon="inline-start" aria-hidden />
          )}
          {write.isPending ? "Regenerating…" : "Regenerate"}
        </Button>
      </div>
      {error}
      <article
        className={
          write.isPending ? "opacity-60 transition-opacity" : undefined
        }
      >
        <LessonMarkdown markdown={lesson} />
      </article>
    </div>
  );
}
