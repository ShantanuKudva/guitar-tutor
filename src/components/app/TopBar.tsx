import { Guitar, Plus } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ThemeSwitcher } from "./ThemeSwitcher";

type TopBarProps = {
  /**
   * Replaces the default Import button, e.g. the ImportDialog trigger.
   * Defaults to a disabled "Import song" button.
   */
  importSlot?: ReactNode;
};

export function TopBar({ importSlot }: TopBarProps) {
  return (
    <header className="border-border bg-background border-b">
      <div className="mx-auto flex min-h-14 max-w-[1180px] flex-wrap items-center gap-x-3.5 gap-y-2 px-4 py-2">
        <Link
          href="/"
          className="font-display flex items-center gap-2 text-[17px] font-bold whitespace-nowrap"
        >
          <Guitar aria-hidden className="text-primary size-[22px]" />
          Guitar Tutor
        </Link>
        <nav aria-label="Main" className="hidden sm:block">
          <Link
            href="/"
            className="text-muted-foreground hover:text-foreground rounded-[calc(var(--radius)-2px)] px-2.5 py-1.5 font-medium transition-colors"
          >
            Library
          </Link>
        </nav>
        <span className="flex-1" />
        <ThemeSwitcher />
        {importSlot ?? (
          <Button size="lg" disabled>
            <Plus data-icon="inline-start" aria-hidden />
            Import song
          </Button>
        )}
      </div>
    </header>
  );
}
