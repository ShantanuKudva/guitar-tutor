"use client";

/*
 * Full-neck strip (port of GT.neck in catalogue/_shared/music.js). Frets are REAL frets: the capo is
 * drawn on its fret, the riff's notes are faint dots, the current notes bright, and a box shows which
 * frets the big fretboard covers. Clicking moves the box. Drawn 1:1 with its container width.
 */

import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { TabNote } from "@/lib/music/tab";
import type { FretWindow } from "@/lib/music/window";
import { cn } from "@/lib/utils";

const INLAY = [3, 5, 7, 9, 15, 17, 19, 21];
/** Real fret wire position along the scale (0 = nut), equal temperament. */
export const scalePos = (n: number) => 1 - Math.pow(2, -n / 12);

/** Width of an element, kept up to date with a ResizeObserver. */
export function useElementWidth(ref: RefObject<HTMLElement | null>, fallback: number) {
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => el.clientWidth && setWidth(el.clientWidth);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

export type NeckStripProps = {
  capo: number;
  /** The fretboard's window in REAL frets (toPhysical). */
  window?: FretWindow | null;
  /** Every note of the part, TAB frets. Open strings are skipped. */
  all?: readonly TabNote[];
  /** Current notes, TAB frets. */
  notes?: readonly TabNote[];
  total?: number;
  /** Called with the REAL fret under the click. */
  onPick?: (physFret: number) => void;
  className?: string;
};

export function NeckStrip({ capo, window: win, all = [], notes = [], total = 15, onPick, className }: NeckStripProps) {
  const box = useRef<HTMLDivElement>(null);
  const W = useElementWidth(box, 640);
  const x0 = 18;
  const right = W - 6;
  const y0 = 7;
  const gap = 4.6;
  const H = y0 + 5 * gap + 20;
  const wx = (n: number) => x0 + (scalePos(n) / scalePos(total)) * (right - x0);
  const cx = (p: number) => (p === 0 ? x0 - 8 : (wx(p - 1) + wx(p)) / 2);
  const pos = (n: TabNote) => (n.f === 0 && capo ? wx(capo) - 3 : cx(n.f + capo));
  const fretAt = (x: number) => {
    for (let n = 1; n <= total; n++) if (x < wx(n)) return n;
    return total;
  };
  const frets = Array.from({ length: total }, (_, i) => i + 1);
  // At the nut the box starts at the capo (which acts as the nut), or just before the nut without one.
  const winLeft = !win ? 0 : win.start === 1 ? (capo ? wx(capo - 1) : x0 - 14) : wx(win.start - 1);

  return (
    <div ref={box} className={cn("w-full", className)}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Whole neck. The box shows which frets are on screen. Click to move it."
        className={cn("block h-auto w-full", onPick && "cursor-pointer")}
        onClick={(e) => {
          if (!onPick) return;
          const rect = e.currentTarget.getBoundingClientRect();
          if (!rect.width) return;
          onPick(fretAt(((e.clientX - rect.left) / rect.width) * W));
        }}
      >
        <rect x={x0} y={y0 - 4} width={right - x0} height={5 * gap + 8} rx={3} fill="var(--fb-wood)" />
        {frets.map((n) => (
          <rect key={n} x={wx(n) - 0.75} y={y0 - 4} width={1.5} height={5 * gap + 8} fill="var(--fb-fret)" />
        ))}
        <rect x={x0 - 2} y={y0 - 4} width={3} height={5 * gap + 8} fill="var(--fb-nut, #efe6d2)" />
        {Array.from({ length: 6 }, (_, s) => (
          <line key={s} x1={x0} x2={right} y1={y0 + s * gap} y2={y0 + s * gap} stroke="var(--fb-string)" strokeWidth={0.6} />
        ))}
        {capo ? <rect x={wx(capo) - 5} y={y0 - 6} width={4} height={5 * gap + 12} rx={2} fill="var(--fb-capo)" /> : null}
        {win ? (
          <rect
            data-testid="neck-window"
            x={winLeft}
            y={1}
            width={wx(Math.min(total, win.start + win.frets - 1)) - winLeft}
            height={5 * gap + 12}
            rx={4}
            fill="var(--neck-window)"
            stroke="var(--fb-note)"
            strokeWidth={1.5}
            className="motion-safe:transition-all motion-safe:duration-200"
          />
        ) : null}
        {all
          .filter((n) => n.f > 0)
          .map((n, i) => (
            <circle key={`a${i}`} cx={pos(n)} cy={y0 + n.s * gap} r={1.8} fill="var(--fb-note)" opacity={0.45} />
          ))}
        {notes
          .filter((n) => n.f > 0 || capo > 0)
          .map((n, i) => (
            <circle key={`n${i}`} className="fb-note-dot" cx={pos(n)} cy={y0 + n.s * gap} r={3.2} fill="var(--fb-note)" />
          ))}
        {frets
          .filter((n) => n === 12 || INLAY.includes(n) || n === capo)
          .map((n) => (
            <text
              key={`l${n}`}
              x={cx(n)}
              y={H - 3}
              textAnchor="middle"
              fontSize={9}
              fill="var(--fb-label)"
              fontFamily="var(--font-mono)"
            >
              {n === capo ? `capo ${n}` : n}
            </text>
          ))}
      </svg>
    </div>
  );
}
