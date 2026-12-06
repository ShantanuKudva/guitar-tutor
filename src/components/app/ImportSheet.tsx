"use client";

import { useMutation } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ErrorAlert, splitHeadline } from "./ErrorAlert";
import {
  discardQuietly,
  ImportRun,
  startImport,
  type ImportRunView,
} from "./ImportRun";

export type ImportTarget = {
  url: string;
  title: string;
  artist: string;
  /** What is being added, e.g. "Tab · ver 2". */
  label: string;
};

type ImportSheetProps = {
  /** The version to import. The import starts as soon as this is set. */
  target: ImportTarget | null;
  onClose: () => void;
};

/** Imports a link without the Import dialog: progress, then review, in a side sheet. */
export function ImportSheet({ target, onClose }: ImportSheetProps) {
  return target ? (
    <ImportSheetBody key={target.url} target={target} onClose={onClose} />
  ) : null;
}

function ImportSheetBody({
  target,
  onClose,
}: {
  target: ImportTarget;
  onClose: () => void;
}) {
  const [jobId, setJobId] = useState<string | null>(null);
  const [view, setView] = useState<ImportRunView>("progress");

  const start = useMutation({
    mutationFn: startImport,
    onSuccess: setJobId,
  });

  // Start once when the sheet opens for this target.
  const started = useRef(false);
  const { mutate } = start;
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    mutate({ url: target.url, instrument: "acoustic" });
  }, [mutate, target.url]);

  const close = () => {
    // Closing while an import is running or waiting for review throws it away.
    if (jobId && (view === "progress" || view === "review"))
      discardQuietly(jobId);
    onClose();
  };

  const busy = start.isPending || (jobId !== null && view !== "failed");

  return (
    <Sheet open onOpenChange={(open) => !open && close()}>
      <SheetContent
        side="right"
        className="w-full gap-0 sm:max-w-2xl"
        onInteractOutside={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <SheetHeader className="border-b px-5 pt-5 pb-3">
          <SheetTitle className="font-display text-lg font-bold">
            {view === "review"
              ? "Check what Claude found"
              : view === "failed"
                ? "Couldn't import this song"
                : `Adding ${target.title}`}
          </SheetTitle>
          <SheetDescription>
            {view === "review"
              ? "Anything Claude had to guess is flagged. Fix the details, then save it or throw it away."
              : `${target.artist} · ${target.label} · ultimate-guitar.com`}
          </SheetDescription>
        </SheetHeader>

        <div className="grid flex-1 content-start gap-4 overflow-y-auto px-5 py-5">
          {!jobId && start.isPending && (
            <p className="text-muted-foreground flex items-center gap-2 text-sm">
              <Loader2 aria-hidden className="size-4 animate-spin" />
              Starting the import…
            </p>
          )}
          {!jobId && start.error && (
            <>
              <ErrorAlert
                {...splitHeadline(
                  start.error.message,
                  "The import didn't start",
                )}
                onRetry={() =>
                  mutate({ url: target.url, instrument: "acoustic" })
                }
                retrying={start.isPending}
              />
              <div className="flex justify-end">
                <Button variant="outline" onClick={close}>
                  Close
                </Button>
              </div>
            </>
          )}
          {jobId && (
            <ImportRun
              jobId={jobId}
              onJobId={setJobId}
              onViewChange={setView}
              onClose={close}
              onFinished={onClose}
            />
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
