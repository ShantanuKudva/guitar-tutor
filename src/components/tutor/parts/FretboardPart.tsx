"use client";

import type { UiToolInputs } from "./types";

const STRING_NAMES = ["e", "B", "G", "D", "A", "E"];
const INLAYS = new Set([3, 5, 7, 9, 15, 17, 19, 21]);

/** A small fretboard. Tab frets count from the capo; the board shows real fret numbers. */
export function FretboardPart({ input }: { input: UiToolInputs["show_fretboard"] }) {
  const capo = input.capo ?? 0;
  const notes = input.notes.map((n) => ({ string: n.string, tab: n.fret, real: n.fret + capo }));
  const reals = notes.map((n) => n.real).filter((f) => f > 0);
  const maxReal = Math.max(capo, ...reals, 1);
  const minReal = Math.min(capo || Infinity, ...reals, maxReal);
  const first = minReal <= 4 ? 1 : minReal - 1;
  const last = Math.max(first + 4, maxReal + 1);
  const count = last - first + 1;

  const left = 26;
  const top = 12;
  const fretW = 34;
  const gap = 14;
  const width = left + count * fretW + 10;
  const height = top + gap * 5 + 26;
  const showNut = first === 1;
  // x of the wire at the right edge of real fret f; a fretted note sits mid-way between wires.
  const wireX = (f: number) => left + (f - first + 1) * fretW;
  const noteX = (real: number) => (real === 0 ? left - 12 : wireX(real) - fretW / 2);
  const y = (s: number) => top + s * gap;

  return (
    <figure className="grid gap-1.5 rounded-lg border bg-card p-3">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full max-w-[420px] text-foreground"
        role="img"
        aria-label={`Fretboard, frets ${first} to ${last}${capo ? `, capo on fret ${capo}` : ""}`}
      >
        {[...Array(count).keys()].map((i) => {
          const f = first + i;
          const cx = wireX(f) - fretW / 2;
          return INLAYS.has(f) || f === 12 ? (
            <circle key={`in${f}`} cx={cx} cy={top + gap * 2.5} r={3} className="fill-muted-foreground/25" />
          ) : null;
        })}
        {STRING_NAMES.map((name, s) => (
          <g key={name + s}>
            <text x={4} y={y(s) + 4} className="fill-muted-foreground" fontSize={10} fontFamily="var(--font-mono)">
              {name}
            </text>
            <line x1={left} x2={wireX(last)} y1={y(s)} y2={y(s)} stroke="currentColor" strokeOpacity={0.55} strokeWidth={1 + s * 0.2} />
          </g>
        ))}
        <line x1={left} x2={left} y1={top} y2={y(5)} stroke="currentColor" strokeWidth={showNut ? 4 : 1} />
        {[...Array(count).keys()].map((i) => {
          const f = first + i;
          return (
            <g key={`f${f}`}>
              <line x1={wireX(f)} x2={wireX(f)} y1={top} y2={y(5)} stroke="currentColor" strokeOpacity={0.35} />
              <text x={wireX(f) - fretW / 2} y={y(5) + 18} textAnchor="middle" fontSize={10} className="fill-muted-foreground">
                {f}
              </text>
            </g>
          );
        })}
        {capo > 0 && capo >= first && capo <= last && (
          <rect
            x={wireX(capo) - fretW / 2 - 4}
            y={top - 6}
            width={8}
            height={gap * 5 + 12}
            rx={4}
            className="fill-muted-foreground/70"
          >
            <title>{`Capo on fret ${capo}`}</title>
          </rect>
        )}
        {notes.map((n, i) => (
          <g key={i}>
            <circle cx={noteX(n.real)} cy={y(n.string)} r={6} className="fill-primary" />
            <title>{`${STRING_NAMES[n.string]} string, fret ${n.real}${capo ? ` (tab ${n.tab})` : ""}`}</title>
          </g>
        ))}
      </svg>
      {(input.caption || capo > 0) && (
        <figcaption className="text-xs text-muted-foreground">
          {input.caption}
          {capo > 0 && <span>{input.caption ? " · " : ""}Capo on fret {capo}; numbers are real frets.</span>}
        </figcaption>
      )}
    </figure>
  );
}
