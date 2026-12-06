import { connection } from "next/server";
import { Suspense } from "react";
import { ImportDialog } from "@/components/app/ImportDialog";
import { LibraryGrid } from "@/components/app/LibraryGrid";
import { SongSearch, type LibraryRef } from "@/components/app/SongSearch";
import { TopBar } from "@/components/app/TopBar";
// Bento.Item is a static property, which the client boundary drops; server components import BentoItem.
import { Bento, BentoItem } from "@/components/shared/bento";
import { Skeleton } from "@/components/ui/skeleton";
import { brokenSongTitle } from "@/components/app/song-format";
import { ensureSeeded, listSongs, listTrash } from "@/lib/song/store";

type HomeProps = {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

// Not async: searchParams is awaited inside the Suspense boundary so the shell stays static.
export default function Home({ searchParams }: HomeProps) {
  return (
    <>
      <TopBar importSlot={<ImportDialog />} />
      <main className="mx-auto w-full max-w-[1180px] px-4 py-8">
        <h1 className="font-display mb-5 text-3xl font-bold tracking-tight">
          Library
        </h1>
        <Suspense fallback={<LibrarySkeleton />}>
          <Library searchParams={searchParams} />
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

/** ?deleted=<trashId>, set after deleting a song from its own page: the banner offers Undo. */
async function justDeleted(searchParams: HomeProps["searchParams"]) {
  const id = (await searchParams).deleted;
  if (typeof id !== "string" || !id) return undefined;
  const entry = (await listTrash()).find((t) => t.id === id);
  if (!entry) return undefined;
  return {
    trashId: entry.id,
    title: entry.title ?? brokenSongTitle(entry.slug),
  };
}

async function Library({ searchParams }: HomeProps) {
  const [{ entries, now }, deleted] = await Promise.all([
    loadLibrary(),
    justDeleted(searchParams),
  ]);
  // Search marks results "In library" by slug or by the link a song was imported from.
  const library: LibraryRef[] = entries.map((e) => ({
    slug: e.slug,
    source: e.song?.meta.source ?? e.hint?.source,
  }));
  // One bento for the page: "Find a new song" adds songs, "Your songs" filters
  // the ones already saved. Each is a full-width item so the two read as separate.
  return (
    <Bento className="gap-7">
      <BentoItem>
        <SongSearch library={library} />
      </BentoItem>
      <BentoItem>
        <LibraryGrid entries={entries} now={now} deleted={deleted} />
      </BentoItem>
    </Bento>
  );
}

function LibrarySkeleton() {
  return (
    <Bento className="gap-7" aria-busy="true" aria-label="Loading songs">
      <BentoItem>
        <Skeleton className="h-[140px] w-full" />
      </BentoItem>
      <BentoItem className="grid gap-3">
        <Skeleton className="h-6 w-40" />
        <div className="flex gap-2.5">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-8 w-64" />
        </div>
        <Bento>
          <BentoItem span={8} md={12}>
            <Skeleton className="h-[200px]" />
          </BentoItem>
          {[0, 1].map((i) => (
            <BentoItem key={i} span={4} md={6}>
              <Skeleton className="h-[200px]" />
            </BentoItem>
          ))}
        </Bento>
      </BentoItem>
    </Bento>
  );
}
