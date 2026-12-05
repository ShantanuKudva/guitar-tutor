import type { ReactNode } from "react";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from "@/components/ui/empty";
import { cn } from "@/lib/utils";

type PageStateProps = {
  icon: ReactNode;
  title: string;
  description: string;
  /** Buttons, primary first. */
  children?: ReactNode;
  tone?: "default" | "destructive";
};

/** A whole-page message (404, 500): icon, title, one sentence, actions. */
export function PageState({ icon, title, description, children, tone = "default" }: PageStateProps) {
  return (
    <Empty className="mt-10 border py-12">
      <EmptyHeader>
        <EmptyMedia variant="icon" className={cn("size-10", tone === "destructive" && "text-destructive")}>
          {icon}
        </EmptyMedia>
        <h1 data-slot="empty-title" className="font-display text-xl font-bold tracking-tight">
          {title}
        </h1>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {children && <EmptyContent className="flex-row flex-wrap justify-center gap-2">{children}</EmptyContent>}
    </Empty>
  );
}
