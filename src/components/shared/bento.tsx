/**
 * bento.tsx: the 12-column bento grid every Guitar Tutor page lays out on.
 *
 *   <Bento>
 *     <Bento.Item span={8}>…</Bento.Item>          // 8 of 12 at ≥1100px, full width below
 *     <Bento.Item span={4} md={6}>…</Bento.Item>   // 4 of 12 at ≥1100px, 6 of 12 at ≥700px, full width below
 *   </Bento>
 *
 * Ported from the hawksecure bento primitive (same API and literal-map approach),
 * with breakpoints suited to this app. Design source: catalogue/pages/library.html.
 *
 * Responsive:
 *   ≥1100px  item takes `span` columns
 *   ≥700px   item takes `md` columns (default 12, so it stays full width)
 *   <700px   every item is full width (one column)
 *
 * Tailwind purge safety: span classes come from the static COL_SPAN / MD_SPAN
 * maps, never from template literals like `min-[1100px]:col-span-${n}`, which
 * Tailwind's scanner cannot see and would drop from the production CSS.
 *
 * Layout only: no colour. The grid sets columns and gap; row heights come from
 * content, and items in a row stretch to the tallest one. Items carry min-w-0 so
 * long content wraps or truncates inside its cell instead of widening the track
 * and overlapping the next item. No ARIA role: children carry the semantics,
 * and DOM order is visual order.
 */

"use client";

import { createContext, useContext, type HTMLAttributes, type ReactElement } from "react";
import { cn } from "@/lib/utils";

/** True when the parent <Bento> is in auto-fit mode; items then drop their span classes. */
const BentoAutoFitContext = createContext(false);

/** Purge-safe literal map of auto-fit minimum track widths. */
const AUTO_FIT_MIN = {
  160: "grid-cols-[repeat(auto-fit,minmax(160px,1fr))]",
  200: "grid-cols-[repeat(auto-fit,minmax(200px,1fr))]",
  240: "grid-cols-[repeat(auto-fit,minmax(240px,1fr))]",
  280: "grid-cols-[repeat(auto-fit,minmax(280px,1fr))]",
  320: "grid-cols-[repeat(auto-fit,minmax(320px,1fr))]",
} as const;

export type BentoMinItemWidth = keyof typeof AUTO_FIT_MIN;

/** Columns (out of 12) an item takes at a breakpoint. */
export type BentoSpan = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;

/** Span at ≥1100px. Every class is a complete literal so Tailwind keeps it. */
const COL_SPAN: Record<BentoSpan, string> = {
  1: "min-[1100px]:col-span-1",
  2: "min-[1100px]:col-span-2",
  3: "min-[1100px]:col-span-3",
  4: "min-[1100px]:col-span-4",
  5: "min-[1100px]:col-span-5",
  6: "min-[1100px]:col-span-6",
  7: "min-[1100px]:col-span-7",
  8: "min-[1100px]:col-span-8",
  9: "min-[1100px]:col-span-9",
  10: "min-[1100px]:col-span-10",
  11: "min-[1100px]:col-span-11",
  12: "min-[1100px]:col-span-12",
};

/** Span at ≥700px. */
const MD_SPAN: Record<BentoSpan, string> = {
  1: "min-[700px]:col-span-1",
  2: "min-[700px]:col-span-2",
  3: "min-[700px]:col-span-3",
  4: "min-[700px]:col-span-4",
  5: "min-[700px]:col-span-5",
  6: "min-[700px]:col-span-6",
  7: "min-[700px]:col-span-7",
  8: "min-[700px]:col-span-8",
  9: "min-[700px]:col-span-9",
  10: "min-[700px]:col-span-10",
  11: "min-[700px]:col-span-11",
  12: "min-[700px]:col-span-12",
};

export interface BentoItemProps extends HTMLAttributes<HTMLDivElement> {
  /** Columns at ≥1100px. Default 12. */
  span?: BentoSpan;
  /** Columns at ≥700px. Default 12 (full width until the wide breakpoint). */
  md?: BentoSpan;
}

function BentoItem({ span = 12, md = 12, className, children, ...rest }: BentoItemProps): ReactElement {
  const autoFit = useContext(BentoAutoFitContext);
  // In auto-fit mode every item is one equal track; 12-column span classes would break it.
  const spanClasses = autoFit
    ? ""
    : cn("col-span-12", MD_SPAN[md] ?? MD_SPAN[12], COL_SPAN[span] ?? COL_SPAN[12]);
  return (
    <div className={cn("min-w-0", spanClasses, className)} {...rest}>
      {children}
    </div>
  );
}

export interface BentoProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * Auto-fit mode for equal-width strips: `repeat(auto-fit, minmax(min, 1fr))`.
   * Items pack as many per row as fit and `span` / `md` are ignored.
   */
  autoFit?: boolean;
  /** Minimum track width in px for auto-fit mode. Default 240. */
  minItemWidth?: BentoMinItemWidth;
}

function BentoBase({ autoFit = false, minItemWidth = 240, className, children, ...rest }: BentoProps): ReactElement {
  // grid-cols-12 is repeat(12, minmax(0, 1fr)) in Tailwind 4; gap-3 is 12px.
  const cols = autoFit ? (AUTO_FIT_MIN[minItemWidth] ?? AUTO_FIT_MIN[240]) : "grid-cols-12";
  return (
    <BentoAutoFitContext.Provider value={autoFit}>
      <div className={cn("grid gap-3", cols, className)} {...rest}>
        {children}
      </div>
    </BentoAutoFitContext.Provider>
  );
}

const Bento = BentoBase as typeof BentoBase & { Item: typeof BentoItem };
Bento.Item = BentoItem;

export { Bento, BentoItem };
