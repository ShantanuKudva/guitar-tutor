"use client";

import { RotateCcw, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { ImportDialog } from "./ImportDialog";
import { PageState } from "./PageState";
import { TopBar } from "./TopBar";

export type ErrorPageProps = { error: unknown; retry: () => void };

/** Body of error.tsx: a plain apology, Try again, and a way home. Details go to the console only. */
export function ErrorPage({ error, retry }: ErrorPageProps) {
  useEffect(() => {
    // Server errors arrive with a digest that matches the server log entry.
    const digest = error instanceof Error ? (error as Error & { digest?: string }).digest : undefined;
    console.error("[page] render failed", digest ? `digest ${digest}` : "", error);
  }, [error]);

  return (
    <>
      <TopBar importSlot={<ImportDialog />} />
      <main className="mx-auto w-full max-w-[1180px] px-4">
        <PageState
          tone="destructive"
          icon={<TriangleAlert aria-hidden />}
          title="Something went wrong on our side"
          description="This page didn't load. Try again, or go back to your Library."
        >
          <Button onClick={() => retry()}>
            <RotateCcw data-icon="inline-start" aria-hidden />
            Try again
          </Button>
          <Button asChild variant="outline">
            <Link href="/">Back to Library</Link>
          </Button>
        </PageState>
      </main>
    </>
  );
}
