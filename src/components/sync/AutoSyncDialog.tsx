"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { Song } from "@/lib/song/schema";
import { AutoSyncPanel, type SyncFile } from "./AutoSyncPanel";

/** The query parameter the import flow uses to open Auto-sync on the song page: `?autosync=<jobId>`. */
export const AUTOSYNC_PARAM = "autosync";

export type AutoSyncDialogProps = {
  slug: string;
  song: Song;
  /** Controlled open state. Leave both unset to let the trigger (or `?autosync=`) open it. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Optional button that opens the dialog. */
  trigger?: ReactNode;
  /** Follow this run when the dialog opens. Defaults to `?autosync=<id>` from the address bar. */
  initialJobId?: string;
  /** Read `?autosync=<id>` from the address bar and open for it (then drop it from the address). Default true. */
  fromQuery?: boolean;
  onAccepted?: (sync: SyncFile, bpm?: number) => void;
};

/** Auto-sync in a dialog. The panel inside is the same AutoSyncPanel that can be embedded directly. */
export function AutoSyncDialog({ slug, song, open, onOpenChange, trigger, initialJobId, fromQuery = true, onAccepted }: AutoSyncDialogProps) {
  const [innerOpen, setInnerOpen] = useState(false);
  const [queryJob, setQueryJob] = useState<string | undefined>();

  useEffect(() => {
    if (!fromQuery || typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const id = url.searchParams.get(AUTOSYNC_PARAM);
    if (!id) return;
    url.searchParams.delete(AUTOSYNC_PARAM);
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    // reading the address bar is an external sync, so it happens in an effect
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setQueryJob(id);
    if (open === undefined) setInnerOpen(true);
    else onOpenChange?.(true);
  }, [fromQuery, open, onOpenChange]);

  const isOpen = open ?? innerOpen;
  const setOpen = (v: boolean) => {
    if (open === undefined) setInnerOpen(v);
    onOpenChange?.(v);
  };

  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      {trigger ? <DialogTrigger asChild>{trigger}</DialogTrigger> : null}
      <DialogContent className="gap-4 sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Auto-sync from YouTube</DialogTitle>
          <DialogDescription>
            Finds where each line is sung in the record, so playback can follow it. Check the timings, then accept or discard them.
          </DialogDescription>
        </DialogHeader>
        <AutoSyncPanel slug={slug} song={song} initialJobId={initialJobId ?? queryJob} onAccepted={onAccepted} />
      </DialogContent>
    </Dialog>
  );
}

export default AutoSyncDialog;
