import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { DeleteSongMenu } from "@/components/app/DeleteSongMenu";
import { ImportDialog } from "@/components/app/ImportDialog";
import { SongHeader } from "@/components/app/SongHeader";
import { brokenSongTitle, sourceUrl } from "@/components/app/song-format";
import { SongTabs } from "@/components/app/SongTabs";
import { TopBar } from "@/components/app/TopBar";
import { PlayerProvider } from "@/components/player/PlayerContext";
import { TutorSheet } from "@/components/tutor/TutorSheet";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getLesson, getSong } from "@/lib/song/store";

type SongPageProps = { params: Promise<{ slug: string }> };

// Not async: params is awaited inside the Suspense boundary so the top bar and
// fallback stay in the static shell (cacheComponents).
export default function SongPage({ params }: SongPageProps) {
  return (
    <>
      <TopBar importSlot={<ImportDialog />} />
      <main className="mx-auto w-full max-w-[1180px] px-4 pb-12">
        <Suspense fallback={<SongSkeleton />}>
          <SongLoader params={params} />
        </Suspense>
      </main>
    </>
  );
}

async function SongLoader({ params }: SongPageProps) {
  const { slug } = await params;
  await connection();
  const entry = await getSong(slug);
  if (!entry) notFound();

  if (!entry.song) {
    // The technical reason stays in the server log (warn: expected data, not a crash).
    console.warn(`[song] ${slug}/song.json can't be read:\n${entry.error}`);
    return (
      <div className="grid max-w-[760px] gap-4 pt-[18px]">
        <div className="flex items-center justify-between gap-3">
          <Link
            href="/"
            className="text-muted-foreground hover:text-foreground w-fit text-[13px]"
          >
            ← Library
          </Link>
          <DeleteSongMenu slug={slug} title={brokenSongTitle(slug, entry.hint)} />
        </div>
        <h1 className="font-display text-[clamp(26px,4vw,34px)] leading-[1.05] font-bold tracking-[-0.02em]">
          {brokenSongTitle(slug, entry.hint)}
        </h1>
        <Alert variant="destructive">
          <TriangleAlert aria-hidden />
          <AlertTitle>This song couldn&apos;t be opened.</AlertTitle>
          <AlertDescription className="[&_p:not(:last-child)]:mb-0">
            <p>Import it again from the same link to fix it.</p>
            <ImportDialog
              defaultUrl={sourceUrl(entry.hint?.source)}
              trigger={
                <Button variant="outline" size="sm" className="text-foreground mt-2">
                  Import again
                </Button>
              }
            />
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  const song = entry.song;
  const lesson = await getLesson(slug);
  return (
    <>
      <SongHeader slug={slug} song={song} />
      <PlayerProvider song={song}>
        <SongTabs
          slug={slug}
          song={song}
          lesson={lesson}
          tutor={<TutorSheet slug={slug} song={song} />}
        />
      </PlayerProvider>
    </>
  );
}

function SongSkeleton() {
  return (
    <div
      className="grid gap-3 pt-[18px]"
      aria-busy="true"
      aria-label="Loading song"
    >
      <Skeleton className="h-4 w-16" />
      <Skeleton className="h-8 w-72" />
      <Skeleton className="h-4 w-40" />
      <Skeleton className="mt-3 h-8 w-64" />
      <Skeleton className="mt-4 h-[420px] w-full" />
    </div>
  );
}
