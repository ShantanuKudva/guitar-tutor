"use client";

import { Ellipsis, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { errorMessage, fetchJson } from "@/lib/http";
import { cn } from "@/lib/utils";

export type DeletedSong = { trashId: string; slug: string; title: string };

type DeleteSongMenuProps = {
  slug: string;
  title: string;
  /** Called after the song is in the trash. Without it, the page goes to the Library, which offers Undo. */
  onDeleted?: (deleted: DeletedSong) => void;
  className?: string;
};

/** Moves a song to the trash. Undo lives with the caller. */
export async function deleteSongRequest(slug: string): Promise<string> {
  const { trashId } = await fetchJson<{ trashId: string }>(
    `/api/songs/${encodeURIComponent(slug)}`,
    { method: "DELETE" },
  );
  return trashId;
}

/** Puts a deleted song back. Resolves to its slug. */
export async function restoreSongRequest(trashId: string): Promise<string> {
  const { slug } = await fetchJson<{ slug: string }>(
    `/api/songs/trash/${encodeURIComponent(trashId)}/restore`,
    {
      method: "POST",
    },
  );
  return slug;
}

/** The ⋯ button on a song card or the song page, with "Delete from library" and its confirmation. */
export function DeleteSongMenu({
  slug,
  title,
  onDeleted,
  className,
}: DeleteSongMenuProps) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    setPending(true);
    setError(null);
    try {
      const trashId = await deleteSongRequest(slug);
      setConfirming(false);
      if (onDeleted) onDeleted({ trashId, slug, title });
      else router.push(`/?deleted=${encodeURIComponent(trashId)}`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`More actions for ${title}`}
            className={cn(
              "text-muted-foreground hover:text-foreground data-[state=open]:bg-muted",
              className,
            )}
          >
            <Ellipsis aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              setError(null);
              setConfirming(true);
            }}
          >
            <Trash2 aria-hidden />
            Delete from library
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog
        open={confirming}
        onOpenChange={(open) => !pending && setConfirming(open)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="[overflow-wrap:anywhere]">
              Delete {title}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              It moves to the trash. You can undo this right after.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error ? (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={pending}
              onClick={(e) => {
                // Stay open until the request settles, so a failure can be shown here.
                e.preventDefault();
                void confirm();
              }}
            >
              {pending ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
