"use client";

import { useRouter } from "next/navigation";
import type { Song } from "@/lib/song/schema";
import { AutoSyncDialog } from "./AutoSyncDialog";

/**
 * Renders nothing until the page is opened with `?autosync=<jobId>` (the import flow does that after
 * "Save to Library" with a recording picked); then opens Auto-sync following that run.
 * After Accept it refreshes the page data so the player picks up the new sync.json.
 */
export function AutoSyncFromQuery({ slug, song }: { slug: string; song: Song }) {
  const router = useRouter();
  return <AutoSyncDialog slug={slug} song={song} onAccepted={() => router.refresh()} />;
}
