"use client";

import { useMutation } from "@tanstack/react-query";
import { FileUp, Loader2, Plus, X } from "lucide-react";
import { useId, useState, type DragEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { fetchJson, HttpError, MESSAGES } from "@/lib/http";
import { cn } from "@/lib/utils";
import { ErrorAlert, splitHeadline } from "./ErrorAlert";
import { ImportProgress } from "./ImportProgress";
import { ImportReview } from "./ImportReview";
import { type ImportDraft, type ImportFailure } from "./import-types";

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
const FILE_EXT = /\.(pdf|jpe?g|png|heic|heif|gp|gp3|gp4|gp5|gpx|gp7|xml|musicxml|mxl)$/i;
const ACCEPT =
  ".pdf,.jpg,.jpeg,.png,.heic,.heif,.gp,.gp3,.gp4,.gp5,.gpx,.gp7,.xml,.musicxml,.mxl,application/pdf,image/jpeg,image/png,image/heic,image/heif";

type View = "form" | "progress" | "review" | "failed";

/** Returns an error message, or null when the file can be imported. */
export function checkFile(file: File): string | null {
  if (!FILE_EXT.test(file.name)) return "Use a PDF, photo (JPG, PNG, HEIC), Guitar Pro or MusicXML file.";
  if (file.size > MAX_FILE_BYTES) return MESSAGES.tooLarge;
  return null;
}

function isHttpUrl(s: string): boolean {
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

async function startImport(input: {
  url?: string;
  file?: File;
  instrument: string;
}): Promise<string> {
  const form = new FormData();
  if (input.file) form.append("file", input.file);
  else if (input.url) form.append("url", input.url);
  form.append("instrument", input.instrument);
  const { id } = await fetchJson<{ id?: string }>("/api/import", {
    method: "POST",
    body: form,
  });
  if (!id) throw new HttpError(500, "server_error", MESSAGES.server);
  return id;
}

async function retryImport(jobId: string): Promise<string> {
  const { id } = await fetchJson<{ id?: string }>(
    `/api/import/${encodeURIComponent(jobId)}/retry`,
    { method: "POST" },
  );
  if (!id) throw new HttpError(500, "server_error", MESSAGES.server);
  return id;
}

function discardQuietly(jobId: string) {
  fetch(`/api/import/${encodeURIComponent(jobId)}`, { method: "DELETE" }).catch(
    () => {},
  );
}

const fmtSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

type ImportDialogProps = {
  /** Custom trigger element. Defaults to the "Import song" button. */
  trigger?: ReactNode;
  /** Prefills the link field each time the dialog opens, e.g. to import a song again. */
  defaultUrl?: string;
};

const isRetryable = (e: Error) => !(e instanceof HttpError) || e.retryable;

export function ImportDialog({ trigger, defaultUrl }: ImportDialogProps = {}) {
  const ids = useId();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("form");
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [draft, setDraft] = useState<ImportDraft | null>(null);
  const [failure, setFailure] = useState<ImportFailure | null>(null);
  const [source, setSource] = useState("");

  const start = useMutation({
    mutationFn: startImport,
    onSuccess: (id) => {
      setJobId(id);
      setView("progress");
    },
  });
  const retry = useMutation({
    mutationFn: retryImport,
    onSuccess: (id) => {
      setJobId(id);
      setFailure(null);
      setView("progress");
    },
  });

  const reset = () => {
    setView("form");
    setUrl("");
    setFile(null);
    setFileError(null);
    setJobId(null);
    setDraft(null);
    setFailure(null);
    setSource("");
    start.reset();
    retry.reset();
  };

  const onOpenChange = (next: boolean) => {
    // Closing while an import is running or waiting for review throws it away.
    // A failed import stays on the server in data/imports/failed.
    if (!next && jobId && (view === "progress" || view === "review"))
      discardQuietly(jobId);
    if (!next) reset();
    else if (defaultUrl) setUrl(defaultUrl);
    setOpen(next);
  };

  const pickFile = (f: File | undefined | null) => {
    if (!f) return;
    const err = checkFile(f);
    setFileError(err);
    setFile(err ? null : f);
    if (!err) setUrl("");
  };

  const onDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setDragging(false);
    pickFile(e.dataTransfer.files?.[0]);
  };

  const trimmedUrl = url.trim();
  const urlInvalid = trimmedUrl !== "" && !isHttpUrl(trimmedUrl);
  const canImport =
    !start.isPending && (file !== null || (trimmedUrl !== "" && !urlInvalid));

  const submit = () => {
    if (!canImport) return;
    if (file) {
      setSource(file.name);
      start.mutate({ file, instrument: "acoustic" });
    } else {
      setSource(new URL(trimmedUrl).hostname.replace(/^www\./, ""));
      start.mutate({ url: trimmedUrl, instrument: "acoustic" });
    }
  };

  const tryAnother = () => {
    setView("form");
    setJobId(null);
    setFailure(null);
    setFile(null);
    setFileError(null);
    start.reset();
    retry.reset();
  };

  const title = {
    form: "Import a song",
    progress: "Importing…",
    review: "Check what Claude found",
    failed: "Couldn't import this song",
  }[view];
  const description =
    view === "form"
      ? "Guitar Tutor reads the sheet and builds a practice page and a lesson."
      : view === "review"
        ? "Anything Claude had to guess is flagged. Fix the details, then save it or throw it away."
        : source;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button size="lg">
            <Plus data-icon="inline-start" aria-hidden />
            Import song
          </Button>
        )}
      </DialogTrigger>
      <DialogContent
        className={cn(
          "gap-4",
          view === "review" ? "sm:max-w-3xl" : "sm:max-w-lg",
        )}
        onInteractOutside={(e) => {
          if (view !== "form") e.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle className="font-display text-lg">{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>

        {view === "form" && (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor={`${ids}-url`}>Tab page link</Label>
              <Input
                id={`${ids}-url`}
                type="url"
                inputMode="url"
                placeholder="https://tabs.ultimate-guitar.com/tab/…"
                value={url}
                aria-invalid={urlInvalid || undefined}
                onChange={(e) => {
                  setUrl(e.target.value);
                  if (e.target.value) setFile(null);
                }}
              />
              {urlInvalid && (
                <p className="text-destructive text-xs">
                  Enter a full link starting with https://
                </p>
              )}
            </div>

            <div className="text-muted-foreground flex items-center gap-3 text-xs before:h-px before:flex-1 before:bg-current/20 after:h-px after:flex-1 after:bg-current/20">
              or
            </div>

            {file ? (
              <div className="border-border flex items-center gap-3 rounded-lg border px-3 py-2.5">
                <FileUp aria-hidden className="text-primary size-5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">
                    {file.name}
                  </div>
                  <div className="text-muted-foreground text-xs">
                    {fmtSize(file.size)}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Remove file"
                  onClick={() => setFile(null)}
                >
                  <X aria-hidden />
                </Button>
              </div>
            ) : (
              <label
                htmlFor={`${ids}-file`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={onDrop}
                className={cn(
                  "text-muted-foreground hover:border-primary grid cursor-pointer place-items-center gap-1 rounded-lg border border-dashed px-4 py-6 text-center text-sm transition-colors",
                  dragging ? "border-primary bg-primary/5" : "border-border",
                )}
              >
                <FileUp aria-hidden className="size-5" />
                <span>
                  Drop a PDF, photo, Guitar Pro or MusicXML file, or{" "}
                  <span className="text-primary underline">choose a file</span>
                </span>
                <span className="text-xs">
                  PDF, photo, Guitar Pro or MusicXML · up to 20 MB
                </span>
                <input
                  id={`${ids}-file`}
                  type="file"
                  accept={ACCEPT}
                  className="sr-only"
                  onChange={(e) => {
                    pickFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
            )}
            {fileError && (
              <p className="text-destructive -mt-2 text-xs">{fileError}</p>
            )}

            <div className="grid gap-1.5">
              <span id={`${ids}-inst`} className="text-sm font-medium">
                Instrument
              </span>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                spacing={0}
                value="acoustic"
                aria-labelledby={`${ids}-inst`}
              >
                <ToggleGroupItem value="acoustic">Acoustic</ToggleGroupItem>
                <ToggleGroupItem value="electric" disabled title="Coming later">
                  Electric · soon
                </ToggleGroupItem>
              </ToggleGroup>
            </div>

            {start.error && (
              <ErrorAlert
                {...splitHeadline(start.error.message, "The import didn't start")}
                onRetry={
                  start.error instanceof HttpError && start.error.status === 413
                    ? () => {
                        setFile(null);
                        start.reset();
                      }
                    : isRetryable(start.error)
                      ? submit
                      : undefined
                }
                retryLabel={
                  start.error instanceof HttpError && start.error.status === 413
                    ? "Choose another file"
                    : "Try again"
                }
                retrying={start.isPending}
              />
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={!canImport}>
                {start.isPending && (
                  <Loader2
                    data-icon="inline-start"
                    className="animate-spin"
                    aria-hidden
                  />
                )}
                Import
              </Button>
            </DialogFooter>
          </form>
        )}

        {(view === "progress" || view === "failed") && jobId && (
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

        {view === "progress" && (
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel import
            </Button>
          </DialogFooter>
        )}

        {view === "failed" && failure && (
          <>
            <ErrorAlert {...splitHeadline(failure.message, "Import failed")} />
            {retry.error && (
              <ErrorAlert
                {...splitHeadline(retry.error.message, "Retry didn't start")}
              />
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Close
              </Button>
              <Button variant="outline" onClick={tryAnother}>
                Try another file
              </Button>
              {failure.retryable && jobId && (
                <Button
                  onClick={() => retry.mutate(jobId)}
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
            </DialogFooter>
          </>
        )}

        {view === "review" && jobId && draft && (
          <ImportReview
            jobId={jobId}
            draft={draft}
            onSaved={() => {
              reset();
              setOpen(false);
            }}
            onDiscarded={() => {
              reset();
              setOpen(false);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
