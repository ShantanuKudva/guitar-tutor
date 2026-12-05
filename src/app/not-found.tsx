import { Music2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { ImportDialog } from "@/components/app/ImportDialog";
import { PageState } from "@/components/app/PageState";
import { TopBar } from "@/components/app/TopBar";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Page not found · Guitar Tutor" };

export default function NotFound() {
  return (
    <>
      <TopBar importSlot={<ImportDialog />} />
      <main className="mx-auto w-full max-w-[1180px] px-4">
        <PageState
          icon={<Music2 aria-hidden />}
          title="This page isn't in your songbook"
          description="The link may be old, or it has a typo. Your songs are all in the Library."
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
