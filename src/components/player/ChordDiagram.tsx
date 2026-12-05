/*
 * Chord diagram (port of GT.chord in catalogue/_shared/music.js).
 * With a capo THE CAPO IS THE NUT: the top bar is drawn as a capo (rubber pad + chrome edge, labelled
 * "capo N") and the shape sits directly under it exactly as the familiar open/barre shape. Row labels
 * stay REAL fret numbers (capo 1 → rows 2, 3, 4, 5). Shapes too high for that view are drawn from
 * their lowest fret with real-fret labels.
 */

import { useId } from "react";
import type { ChordShape } from "@/lib/song/schema";
import { cn } from "@/lib/utils";

const W = 104;
const X0 = 18;
const SW = 15;
const FH = 18;
const MAX_ROWS = 7;

export function ChordDiagram({
  name,
  shape,
  capo = 0,
  className,
}: {
  name: string;
  shape: ChordShape;
  capo?: number;
  className?: string;
}) {
  const gid = "cd" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const fretted = shape.frets.filter((f): f is number => f !== null && f > 0);
  const maxF = fretted.length ? Math.max(...fretted) : 0;
  const minF = fretted.length ? Math.min(...fretted) : 0;
  // atNut: rows hang off the nut (or the capo standing in for it). `first` = TAB fret of row 1.
  const atNut = maxF <= MAX_ROWS;
  const first = atNut ? 1 : minF;
  const rows = atNut ? Math.max(4, maxF) : Math.max(4, maxF - minF + 1);
  const capoBar = atNut && capo > 0;
  const Y0 = capoBar ? 40 : 26;
  const H = Y0 + rows * FH + (capo ? 24 : 10);
  const fy = (tab: number) => Y0 + (tab - first + 0.5) * FH;
  const label = `${name} chord shape${capo ? `, capo on fret ${capo}` : ""}`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className={cn("block h-auto w-full", className)}>
      {capoBar ? (
        <g data-testid="chord-capo">
          <defs>
            <linearGradient id={`${gid}chrome`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#f4f6f8" />
              <stop offset="0.5" stopColor="#a9afb6" />
              <stop offset="1" stopColor="#4f545a" />
            </linearGradient>
          </defs>
          <text x={W / 2} y={11} textAnchor="middle" fontSize={8.5} fontWeight={600} fill="var(--cd-line)" fontFamily="var(--font-sans)">
            {`capo ${capo}`}
          </text>
          {/* rubber pad */}
          <rect x={X0 - 7} y={Y0 - 9} width={SW * 5 + 14} height={9} rx={3} fill="#1d1d1f" />
          {/* chrome edge */}
          <rect x={X0 - 5} y={Y0 - 12} width={SW * 5 + 10} height={4} rx={2} fill={`url(#${gid}chrome)`} stroke="#3f4348" strokeWidth={0.4} />
        </g>
      ) : atNut ? (
        <rect x={X0 - 2} y={Y0 - 5} width={SW * 5 + 4} height={5} rx={1} fill="var(--cd-nut)" />
      ) : null}
      {Array.from({ length: rows + 1 }, (_, f) => (
        <line key={`f${f}`} x1={X0} x2={X0 + SW * 5} y1={Y0 + f * FH} y2={Y0 + f * FH} stroke="var(--cd-line)" />
      ))}
      {Array.from({ length: 6 }, (_, i) => (
        <line key={`s${i}`} x1={X0 + i * SW} x2={X0 + i * SW} y1={Y0} y2={Y0 + rows * FH} stroke="var(--cd-line)" />
      ))}
      {Array.from({ length: rows }, (_, f) => (
        <text
          key={`n${f}`}
          x={3}
          y={Y0 + (f + 0.5) * FH + 3}
          fontSize={8.5}
          fill="var(--cd-line)"
          opacity={0.8}
          fontFamily="var(--font-mono)"
        >
          {first + f + capo}
        </text>
      ))}
      {shape.barre ? (
        <rect x={X0 - 6} y={fy(shape.barre) - 7} width={SW * 5 + 12} height={14} rx={7} fill="var(--fb-note)" />
      ) : null}
      {shape.frets.map((f, s) => {
        const x = X0 + (5 - s) * SW;
        const markY = capoBar ? Y0 - 19 : Y0 - 13;
        if (f === null)
          return (
            <text key={s} x={x} y={markY + 3} textAnchor="middle" fontSize={11} fill="var(--cd-line)">
              ×
            </text>
          );
        if (f === 0)
          return <circle key={s} cx={x} cy={markY} r={3.6} fill="none" stroke="var(--cd-line)" strokeWidth={1.3} />;
        if (shape.barre && f === shape.barre) return null;
        return (
          <g key={s}>
            <circle cx={x} cy={fy(f)} r={7} fill="var(--fb-note)" />
            <text x={x} y={fy(f) + 3.5} textAnchor="middle" fontSize={9} fontWeight={600} fill="var(--fb-note-ink)">
              {shape.fingers[s] || ""}
            </text>
          </g>
        );
      })}
      {capo ? (
        <text x={W / 2} y={H - 6} textAnchor="middle" fontSize={9.5} fill="var(--cd-line)" fontFamily="var(--font-sans)">
          {`${name} shape · capo ${capo}`}
        </text>
      ) : null}
    </svg>
  );
}
