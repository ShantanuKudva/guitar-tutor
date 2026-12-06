import { connection } from "next/server";
import { Suspense } from "react";
import { ImportDialog } from "@/components/app/ImportDialog";
import { LibraryGrid } from "@/components/app/LibraryGrid";
import { SongSearch, type LibraryRef } from "@/components/app/SongSearch";
import { TopBar } from "@/components/app/TopBar";
import { Skeleton } from "@/components/ui/skeleton";
import { ensureSeeded, listSongs } from "@/lib/song/store";

export default function Home() {
  return (
    <>
      <TopBar importSlot={<ImportDialog />} />
      <main className="mx-auto w-full max-w-[1180px] px-4 py-8">
        <h1 className="font-display mb-5 text-3xl font-bold tracking-tight">
          Library
        </h1>
        <Suspense fallback={<LibrarySkeleton />}>
          <Library />
        </Suspense>
      </main>
    </>
  );
}

// Reads data/songs on every request. connection() defers this to request time
// (cacheComponents), and the Suspense boundary above keeps the shell static.
async function loadLibrary() {
  await connection();
  await ensureSeeded();
  const entries = (await listSongs()).map(({ error, ...entry }) => {
    // The technical reason stays in the server log; the page only says the song can't be opened.
    // warn, not error: a damaged file is expected data, and Next's dev overlay counts errors logged during render as issues.
    if (error)
      console.warn(
        `[library] ${entry.slug}/song.json can't be read:\n${error}`,
      );
    return entry;
  });
  // Request time, so the server and client agree on which cards are "New".
  return { entries, now: Date.now() };
}

async function Library() {
  const { entries, now } = await loadLibrary();
  // Search marks results "In library" by slug or by the link a song was imported from.
  const library: LibraryRef[] = entries.map((e) => ({
    slug: e.slug,
    source: e.song?.meta.source ?? e.hint?.source,
  }));
  return (
    <>
      <SongSearch library={library} />
      <LibraryGrid entries={entries} now={now} />
    </>
  );
}

function LibrarySkeleton() {
  return (
    <div className="grid gap-4" aria-busy="true" aria-label="Loading songs">
      <Skeleton className="mb-7 h-11 w-full max-w-[560px]" />
      <div className="flex gap-2.5">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-8 w-64" />
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-[92px]" />
        ))}
      </div>
    </div>
  );
}
