"use client";

import { useMutation } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { fetchJson, HttpError, MESSAGES } from "@/lib/http";
import { ErrorAlert, splitHeadline } from "./ErrorAlert";
import { ImportProgress } from "./ImportProgress";
import { ImportReview } from "./ImportReview";
import { NotesField } from "./NotesField";
import { type ImportDraft, type ImportFailure } from "./import-types";

export type ImportRunView = "progress" | "review" | "failed";

/** Starts an import on the server and returns its job id. */
export async function startImport(input: {
  url?: string;
  file?: File;
  instrument: string;
  /** Notes for Claude: what the user hears on the record. */
  notes?: string;
}): Promise<string> {
  const form = new FormData();
  if (input.file) form.append("file", input.file);
  else if (input.url) form.append("url", input.url);
  form.append("instrument", input.instrument);
  const notes = input.notes?.trim();
  if (notes) form.append("notes", notes);
  const { id } = await fetchJson<{ id?: string }>("/api/import", {
    method: "POST",
    body: form,
  });
  if (!id) throw new HttpError(500, "server_error", MESSAGES.server);
  return id;
}

/** notes: undefined keeps the saved notes; a string replaces them. */
async function retryImport({
  jobId,
  notes,
}: {
  jobId: string;
  notes?: string;
}): Promise<string> {
  const { id } = await fetchJson<{ id?: string }>(
    `/api/import/${encodeURIComponent(jobId)}/retry`,
    notes === undefined
      ? { method: "POST" }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ notes: notes.trim() }),
        },
  );
  if (!id) throw new HttpError(500, "server_error", MESSAGES.server);
  return id;
}

/** Throws away an import that is running or waiting for review. Errors don't matter. */
export function discardQuietly(jobId: string) {
  fetch(`/api/import/${encodeURIComponent(jobId)}`, { method: "DELETE" }).catch(
    () => {},
  );
}

const defaultFooter = (children: ReactNode) => (
  <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
    {children}
  </div>
);

type ImportRunProps = {
  /** The job to follow. Changes when a retry starts a new job. */
  jobId: string;
  /** A retry started a new job. */
  onJobId: (id: string) => void;
  onViewChange?: (view: ImportRunView) => void;
  /** "Cancel import" and "Close". The parent decides whether to discard. */
  onClose: () => void;
  /** Offered on the failure screen when set, e.g. "Try another file". */
  onTryAnother?: () => void;
  tryAnotherLabel?: string;
  /** The song was saved or discarded from the review. */
  onFinished: () => void;
  /** Wraps the action buttons, e.g. in a DialogFooter. */
  footer?: (children: ReactNode) => ReactNode;
  /** The notes the import started with, to prefill "Retry with notes". */
  notes?: string;
};

/** The import after it starts: live progress, then the review, or the failure with retry. */
export function ImportRun({
  jobId,
  onJobId,
  onViewChange,
  onClose,
  onTryAnother,
  tryAnotherLabel = "Try another file",
  onFinished,
  footer = defaultFooter,
  notes: initialNotes = "",
}: ImportRunProps) {
  const [view, setViewState] = useState<ImportRunView>("progress");
  /** The notes the current job runs with. */
  const [notes, setNotes] = useState(initialNotes);
  /** The "Retry with notes" box is open, with this draft. */
  const [notesDraft, setNotesDraft] = useState<string | null>(null);
  const [draft, setDraft] = useState<ImportDraft | null>(null);
  const [failure, setFailure] = useState<ImportFailure | null>(null);

  const setView = (v: ImportRunView) => {
    setViewState(v);
    onViewChange?.(v);
  };

  const retry = useMutation({
    mutationFn: retryImport,
    onSuccess: (id, vars) => {
      if (vars.notes !== undefined) setNotes(vars.notes.trim());
      setNotesDraft(null);
      setFailure(null);
      setView("progress");
      onJobId(id);
    },
  });

  return (
    <>
      {(view === "progress" || view === "failed") && (
        <ImportProgress
          key={jobId}
          jobId={jobId}
          hideBar={view === "failed"}
          onDraft={(d) => {
            setDraft(d);
            setView("review");
          }}
          onError={(f) => {
            setFailure(f);
            setView("failed");
          }}
        />
      )}

      {view === "progress" &&
        footer(
          <Button variant="outline" onClick={onClose}>
            Cancel import
          </Button>,
        )}

      {view === "failed" && failure && (
        <>
          <ErrorAlert {...splitHeadline(failure.message, "Import failed")} />
          {retry.error && (
            <ErrorAlert
              {...splitHeadline(retry.error.message, "Retry didn't start")}
            />
          )}
          {notesDraft !== null ? (
            <>
              <NotesField
                value={notesDraft}
                onChange={setNotesDraft}
                autoFocus
              />
              {footer(
                <>
                  <Button
                    variant="outline"
                    onClick={() => setNotesDraft(null)}
                    disabled={retry.isPending}
                  >
                    Back
                  </Button>
                  <Button
                    onClick={() => retry.mutate({ jobId, notes: notesDraft })}
                    disabled={retry.isPending}
                  >
                    {retry.isPending && (
                      <Loader2
                        data-icon="inline-start"
                        className="animate-spin"
                        aria-hidden
                      />
                    )}
                    Retry with these notes
                  </Button>
                </>,
              )}
            </>
          ) : (
            footer(
              <>
                <Button variant="outline" onClick={onClose}>
                  Close
                </Button>
                {onTryAnother && (
                  <Button variant="outline" onClick={onTryAnother}>
                    {tryAnotherLabel}
                  </Button>
                )}
                {failure.retryable && (
                  <Button
                    variant="outline"
                    onClick={() => setNotesDraft(notes)}
                    disabled={retry.isPending}
                  >
                    Retry with notes
                  </Button>
                )}
                {failure.retryable && (
                  <Button
                    onClick={() => retry.mutate({ jobId })}
                    disabled={retry.isPending}
                  >
                    {retry.isPending && (
                      <Loader2
                        data-icon="inline-start"
                        className="animate-spin"
                        aria-hidden
                      />
                    )}
                    Retry
                  </Button>
                )}
              </>,
            )
          )}
        </>
      )}

      {view === "review" && draft && (
        <ImportReview
          jobId={jobId}
          draft={draft}
          onSaved={onFinished}
          onDiscarded={onFinished}
        />
      )}
    </>
  );
}
