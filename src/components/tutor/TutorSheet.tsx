"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, MessageCircle, RotateCcw, Square, TriangleAlert } from "lucide-react";
import { MessageText } from "@/components/app/ErrorAlert";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage, fetchJson, fetchOk, isAbortError } from "@/lib/http";
import type { Song } from "@/lib/song/schema";
import { PartView } from "./parts/PartView";
import type { ChatMessage, TutorPart } from "./parts/types";

export type TutorSheetProps = { slug: string; song: Song };

/** Three starter questions that fit this song. */
export function starterQuestions(song: Song): string[] {
  const names = Object.keys(song.chords);
  const barre = names.find((n) => song.chords[n].barre !== undefined) ?? names[0];
  const riff = song.riffs[0]?.name;
  return [
    barre ? `How do I finger the ${barre} shape here?` : "Which chord shapes does this song use?",
    riff ? `How should I practise the ${riff}?` : "How should I practise this song?",
    `What tempo should I start at? The song is ${song.meta.bpm} bpm.`,
  ];
}

/** Reads a text/event-stream body and calls onEvent for each `data:` JSON message. */
export async function readSse(body: ReadableStream<Uint8Array>, onEvent: (data: unknown) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const flush = (chunk: string) => {
    const data = chunk
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).replace(/^ /, ""))
      .join("\n");
    if (!data) return;
    try {
      onEvent(JSON.parse(data));
    } catch {
      // ignore malformed frames
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      flush(buf.slice(0, i));
      buf = buf.slice(i + 2);
    }
  }
  if (buf.trim()) flush(buf);
}

const UNAVAILABLE_TITLE = "The tutor isn't available right now";

/** Stands in for an answer (or the chat) when the tutor can't be reached. The chat keeps working. */
export function TutorUnavailable({ message, onRetry, disabled }: { message: string; onRetry?: () => void; disabled?: boolean }) {
  // The server's generic message repeats the title; say what to do instead.
  const detail = message.startsWith(UNAVAILABLE_TITLE) ? "Try again in a moment." : message;
  return (
    <div
      role="alert"
      className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm"
    >
      <TriangleAlert aria-hidden className="row-span-2 mt-0.5 size-4 text-destructive" />
      <p className="font-semibold">{UNAVAILABLE_TITLE}</p>
      <p className="text-muted-foreground">
        <MessageText text={detail} />
      </p>
      {onRetry && (
        <Button type="button" variant="outline" size="sm" className="col-start-2 mt-2 justify-self-start" onClick={onRetry} disabled={disabled}>
          <RotateCcw data-icon="inline-start" aria-hidden />
          Retry
        </Button>
      )}
    </div>
  );
}

function TypingDots() {
  return (
    <span className="inline-flex items-center gap-1 py-1" role="status" aria-label="The tutor is typing">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="size-1.5 animate-bounce rounded-full bg-muted-foreground/60 motion-reduce:animate-none"
          style={{ animationDelay: `${i * 140}ms` }}
        />
      ))}
    </span>
  );
}

export function TutorSheet({ slug, song }: TutorSheetProps) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const starters = useMemo(() => starterQuestions(song), [song]);

  useEffect(() => {
    if (!open || loaded) return;
    let cancelled = false;
    fetchJson<{ messages?: ChatMessage[] }>(`/api/songs/${encodeURIComponent(slug)}/tutor`)
      .then((j) => {
        if (!cancelled) setMessages(Array.isArray(j.messages) ? j.messages : []);
      })
      .catch((e: unknown) => !cancelled && setLoadError(errorMessage(e)))
      .finally(() => !cancelled && setLoaded(true));
    return () => {
      cancelled = true;
    };
  }, [open, loaded, slug]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, busy]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const addPart = useCallback((part: TutorPart) => {
    setMessages((ms) => {
      const last = ms[ms.length - 1];
      if (!last || last.role !== "assistant") return ms;
      return [...ms.slice(0, -1), { ...last, parts: [...last.parts, part] }];
    });
  }, []);

  const ask = useCallback(
    async (text: string) => {
      const message = text.trim();
      if (!message || busy) return;
      setDraft("");
      setBusy(true);
      const at = new Date().toISOString();
      setMessages((ms) => [...ms, { role: "user", text: message, at }, { role: "assistant", parts: [], at }]);
      const abort = new AbortController();
      abortRef.current = abort;
      try {
        const res = await fetchOk(`/api/songs/${encodeURIComponent(slug)}/tutor`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message }),
          signal: abort.signal,
        });
        if (!res.body) throw new Error("empty response");
        await readSse(res.body, (data) => {
          const ev = data as { type?: string };
          if (ev.type === "text" || ev.type === "ui" || ev.type === "error") addPart(ev as TutorPart);
        });
      } catch (e) {
        if (!abort.signal.aborted && !isAbortError(e)) {
          console.error("[tutor] request failed:", e);
          addPart({ type: "error", message: errorMessage(e) });
        }
      } finally {
        if (abortRef.current === abort) abortRef.current = null;
        setBusy(false);
      }
    },
    [busy, slug, addPart],
  );

  /** Drops a failed question and its answer, then asks it again. */
  const retry = (assistantIndex: number) => {
    const question = messages[assistantIndex - 1];
    if (busy || question?.role !== "user") return;
    setMessages((ms) => ms.filter((_, i) => i !== assistantIndex && i !== assistantIndex - 1));
    void ask(question.text);
  };

  const stop = () => abortRef.current?.abort();
  const last = messages[messages.length - 1];
  const waitingForFirstPart = busy && last?.role === "assistant" && last.parts.length === 0;

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="outline">
          <MessageCircle data-icon="inline-start" aria-hidden />
          Ask the tutor
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
        <SheetHeader className="border-b px-4 py-3">
          <SheetTitle>Tutor</SheetTitle>
          <SheetDescription>
            Ask about playing {song.meta.title}
            {song.meta.capo ? ` (capo ${song.meta.capo})` : ""}.
          </SheetDescription>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4" aria-live="polite">
          {!loaded && <p className="text-sm text-muted-foreground">Loading the chat…</p>}
          {loadError && (
            <div className="mb-4">
              <TutorUnavailable
                message={loadError}
                onRetry={() => {
                  setLoadError(null);
                  setLoaded(false);
                }}
              />
            </div>
          )}
          {loaded && !loadError && messages.length === 0 && (
            <div className="grid gap-3">
              <p className="text-sm text-muted-foreground">
                I know this song&apos;s chords, riffs and lesson. Try one of these:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {starters.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => ask(q)}
                    className="rounded-full border bg-background px-3 py-1.5 text-left text-xs hover:bg-muted"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}
          <ul className="grid gap-4">
            {messages.map((m, i) =>
              m.role === "user" ? (
                <li key={i} className="max-w-[88%] justify-self-end rounded-lg bg-primary px-3 py-2 text-sm whitespace-pre-wrap text-primary-foreground">
                  {m.text}
                </li>
              ) : (
                <li key={i} className="grid min-w-0 gap-2">
                  {m.parts.map((p, k) =>
                    p.type === "error" ? (
                      <TutorUnavailable key={k} message={p.message} onRetry={() => retry(i)} disabled={busy} />
                    ) : (
                      <PartView key={k} part={p} onAsk={ask} busy={busy} />
                    ),
                  )}
                </li>
              ),
            )}
          </ul>
          {waitingForFirstPart && <TypingDots />}
          <div ref={endRef} />
        </div>

        <form
          className="flex items-end gap-2 border-t p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(draft);
          }}
        >
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void ask(draft);
              }
            }}
            placeholder="Ask about a chord, riff or tempo…"
            aria-label="Message the tutor"
            rows={1}
            className="max-h-36 min-h-9 resize-none"
          />
          {busy ? (
            <Button type="button" size="icon" variant="outline" onClick={stop} aria-label="Stop">
              <Square aria-hidden />
            </Button>
          ) : (
            <Button type="submit" size="icon" disabled={!draft.trim()} aria-label="Send">
              <ArrowUp aria-hidden />
            </Button>
          )}
        </form>
      </SheetContent>
    </Sheet>
  );
}
