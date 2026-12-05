import { Guitar } from "lucide-react";
import Link from "next/link";
import { ImportDialog } from "@/components/app/ImportDialog";
import { PageState } from "@/components/app/PageState";
import { TopBar } from "@/components/app/TopBar";
import { Button } from "@/components/ui/button";

export default function SongNotFound() {
  return (
    <>
      <TopBar importSlot={<ImportDialog />} />
      <main className="mx-auto w-full max-w-[1180px] px-4">
        <PageState
          icon={<Guitar aria-hidden />}
          title="We couldn't find that song"
          description="It may have been removed, or the link has a typo. Your other songs are in the Library."
        >
          <Button asChild>
            <Link href="/">Back to Library</Link>
          </Button>
          <ImportDialog trigger={<Button variant="outline">Import a song</Button>} />
        </PageState>
      </main>
    </>
  );
}
