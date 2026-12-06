"use client";

/*
 * The big fretboard, drawn with react-guitar.
 *
 * Fret numbers are REAL frets. With a capo on fret N and the window at the nut, the board starts at
 * fret N (`frets.from = capo`): that first column is where the capo clamps, so open strings (tab 0)
 * light up there with their sounding note, and a capo graphic is laid over it. When the window moves
 * up the neck past the capo, `frets.from` follows the window and the capo graphic is hidden.
 *
 * react-guitar shows one finger per string, so `strings` is the current chord shape (shifted by the
 * capo) with the notes being played overriding their strings. renderFinger marks each string's role:
 * played notes are solid, the rest of the shape is a faint ghost.
 *
 * react-guitar uses Emotion; render this client-only (next/dynamic with ssr:false).
 */

import Guitar, { type Theme } from "react-guitar";
import { useId, useSyncExternalStore, type ReactNode } from "react";
import type { ChordShape } from "@/lib/song/schema";
import type { TabNote } from "@/lib/music/tab";
import type { FretWindow } from "@/lib/music/window";
import { FLAT_NAMES, OPEN_MIDI, SHARP_NAMES, STRING_NAMES } from "@/lib/music/notes";
import { bendLabel } from "@/lib/music/meter";
import { cn } from "@/lib/utils";

export type FingerRole = "played" | "ghost" | "prev";
export type Fingering = { strings: number[]; roles: (FingerRole | null)[] };

/**
 * REAL frets per string for react-guitar (index 0 = high e, -1 = nothing shown) and each string's role.
 * Shape and notes are in TAB frets and get shifted by the capo. `prev` (the last event's notes) shows
 * faintly on strings that aren't playing now, when it differs from the shape.
 */
export function computeFingering(
  shape: ChordShape | null | undefined,
  notes: readonly TabNote[],
  capo: number,
  prev: readonly TabNote[] = [],
): Fingering {
  const strings = Array.from({ length: 6 }, () => -1);
  const roles: (FingerRole | null)[] = Array.from({ length: 6 }, () => null);
  shape?.frets.forEach((f, s) => {
    if (f === null || s > 5) return;
    strings[s] = f + capo;
    roles[s] = "ghost";
  });
  const playing = new Set(notes.map((n) => n.s));
  for (const n of prev) {
    if (playing.has(n.s) || n.s > 5) continue;
    if (strings[n.s] === n.f + capo) continue;
    strings[n.s] = n.f + capo;
    roles[n.s] = "prev";
  }
  for (const n of notes) {
    if (n.s > 5) continue;
    strings[n.s] = n.f + capo;
    roles[n.s] = "played";
  }
  return { strings, roles };
}

/** Just the strings array; see computeFingering. */
export function computeStrings(shape: ChordShape | null | undefined, notes: readonly TabNote[], capo: number): number[] {
  return computeFingering(shape, notes, capo).strings;
}

/**
 * react-guitar's `frets` for a REAL-fret window (toPhysical). At the nut with a capo the board starts on
 * the capo's fret; at the nut without one it starts at 0 (the nut column); otherwise at the window start.
 * Columns run from..from+amount.
 */
export function guitarFrets(win: FretWindow, capo: number): { from: number; amount: number } {
  const end = win.start + win.frets - 1;
  const from = win.start === 1 ? capo : win.start;
  return { from, amount: Math.max(1, end - from) };
}

/* ---------------------------------------------------------------- themes */

const INLAY = [3, 5, 7, 9, 15, 17, 19, 21];
function marker(fret: number) {
  if (fret === 12)
    return (
      <span className="gt-inlay-pair">
        <span className="gt-inlay" />
        <span className="gt-inlay" />
      </span>
    );
  return INLAY.includes(fret) ? <span className="gt-inlay" /> : null;
}

// react-guitar runs colours through the `color` package, so these must be plain hex/rgb.
const PLAIN_SILVER = "#d9dbde";
const BRONZE = "#c8955a";

export const GUITAR_THEMES = {
  rosewood: {
    description: "An acoustic guitar with a dark rosewood fretboard, nickel frets, a bone nut and bronze strings",
    color: "#2a1a12",
    nut: { color: "#efe6d2" },
    fret: {
      color: "#4a2b1d",
      separator: { color: "#c9c6bf", shadow: true, radius: true },
      marker,
      counter: { color: "#8b7b6b" },
    },
    string: { color: (s: number) => (s < 2 ? PLAIN_SILVER : BRONZE) },
    finger: { text: { color: "#2a1d0c" }, color: "#e2a33c" },
  },
  practice: {
    description: "A guitar with a pale maple fretboard, nickel frets, a bone nut and bronze strings",
    color: "#f4ecdb",
    nut: { color: "#efe6d2" },
    fret: {
      color: "#ead7ac",
      separator: { color: "#a19e97", shadow: true, radius: true },
      marker,
      counter: { color: "#737373" },
    },
    string: { color: (s: number) => (s < 2 ? "#9a9ea4" : "#a7834f") },
    finger: { text: { color: "#fafafa" }, color: "#262626" },
  },
  practiceDark: {
    description: "A guitar with a pale maple fretboard, nickel frets, a bone nut and bronze strings",
    color: "#2a2722",
    nut: { color: "#efe6d2" },
    fret: {
      color: "#d9c393",
      separator: { color: "#a19e97", shadow: true, radius: true },
      marker,
      counter: { color: "#a3a3a3" },
    },
    string: { color: (s: number) => (s < 2 ? "#8f9399" : "#9c7843") },
    finger: { text: { color: "#171717" }, color: "#ededed" },
  },
  night: {
    description: "A guitar with an ebony fretboard, dark nickel frets and amber fingers",
    color: "#100e14",
    nut: { color: "#e6dcc6" },
    fret: {
      color: "#17141a",
      separator: { color: "#7a7f8b", shadow: true, radius: true },
      marker,
      counter: { color: "#9aa0b4" },
    },
    string: { color: (s: number) => (s < 2 ? "#b9bcc4" : "#a8875a") },
    finger: { text: { color: "#2a1a05" }, color: "#f0b440" },
  },
} satisfies Record<string, Theme>;

export type GuitarThemeName = keyof typeof GUITAR_THEMES;

function subscribeHtml(onChange: () => void) {
  const mo = new MutationObserver(onChange);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-gt", "data-mode"] });
  return () => mo.disconnect();
}
function readGuitarTheme(): GuitarThemeName {
  const d = document.documentElement;
  const gt = d.getAttribute("data-gt");
  if (gt === "night") return "night";
  if (gt === "practice") return d.getAttribute("data-mode") === "dark" ? "practiceDark" : "practice";
  return "rosewood";
}

/** The react-guitar theme matching <html data-gt data-mode>. */
export function useGuitarTheme(): GuitarThemeName {
  return useSyncExternalStore(subscribeHtml, readGuitarTheme, () => "rosewood");
}

/* ---------------------------------------------------------------- layout */

/** Relative column widths: equal-temperament fret spacing; the open (nut) column is narrower. */
function columnGrow(fret: number) {
  if (fret <= 0) return 0.55 * (1 - Math.pow(2, -1 / 12));
  return Math.pow(2, -(fret - 1) / 12) - Math.pow(2, -fret / 12);
}

/** Height of a string row in react-guitar, in em. */
const ROW = 3.33125;
const TOP = 0.5;
const STRING_PX = [0.3, 0.38, 0.5, 0.6, 0.72, 0.84];

const BASE_CSS = `
.gt-fb .guitar{background:transparent!important;border-top-color:transparent!important;overflow:hidden;font-family:inherit}
.gt-fb .guitar .frets .fret{width:auto;min-width:0;flex:1 1 0}
.gt-fb .guitar .frets .fret.mute{display:none}
.gt-fb .guitar .frame .fret{background:transparent}
.gt-fb .guitar .frame .counter{color:var(--fb-label);font-family:var(--font-mono);font-weight:500;font-size:1.15em}
.gt-fb .guitar .fretboard .fret:not(.nut){background-image:
  repeating-linear-gradient(180deg,rgb(0 0 0/.10) 0 1px,transparent 1px 5px),
  repeating-linear-gradient(178deg,rgb(255 255 255/.05) 0 2px,transparent 2px 11px),
  linear-gradient(180deg,rgb(0 0 0/.22),transparent 6%,transparent 94%,rgb(0 0 0/.22))}
.gt-fb .guitar .fretboard .fret.nut{background:linear-gradient(90deg,transparent 0 calc(100% - .8em),var(--gt-nut) calc(100% - .8em));box-shadow:none}
.gt-fb .guitar .fretboard .fret:not(.nut)::before{background:linear-gradient(90deg,#8d8a84,#f4f2ee 45%,#8d8a84);border-right:0;width:.45em;box-shadow:1px 0 2px rgb(0 0 0/.45)}
.gt-fb .guitar .actual-string{opacity:1!important;box-shadow:0 .14em .16em rgb(0 0 0/.35);background-image:linear-gradient(180deg,rgb(255 255 255/.55),transparent 55%,rgb(0 0 0/.3))}
.gt-fb .guitar fieldset.string:nth-of-type(n+3) .actual-string{background-image:repeating-linear-gradient(90deg,rgb(40 25 5/.38) 0 1px,transparent 1px 2.5px),linear-gradient(180deg,rgb(255 255 255/.5),transparent 55%,rgb(0 0 0/.3))}
${STRING_PX.map((h, i) => `.gt-fb .guitar fieldset.string:nth-of-type(${i + 1}) .actual-string{height:${h}em}`).join("\n")}
.gt-fb .guitar .finger{width:min(4.6em,86%);height:2.3em;border-radius:999px;font-family:var(--font-sans);z-index:2}
.gt-fb .guitar .finger:has(> [data-role="played"]){box-shadow:0 0 0 .22em var(--fb-note-ring),0 2px 4px rgb(0 0 0/.4)}
.gt-fb .guitar .finger:has(> [data-role="ghost"]){background:var(--fb-ghost);border-bottom-color:transparent;box-shadow:none;color:transparent}
.gt-fb .guitar .finger:has(> [data-role="prev"]){background:color-mix(in oklab,var(--fb-note) 30%,transparent);border-bottom-color:transparent;box-shadow:none;color:transparent}
[data-gt="night"] .gt-fb .guitar .finger:has(> [data-role="played"]){filter:drop-shadow(0 0 6px oklch(.82 .15 78/.7))}
.gt-fb .gt-note{font-size:1.25em;font-weight:600;line-height:1;white-space:nowrap}
.gt-fb .gt-bend{font-size:.75em;font-weight:700;margin-left:.15em;vertical-align:super}
.gt-fb .gt-inlay{display:block;width:1.5em;height:1.5em;border-radius:50%;background:radial-gradient(circle at 40% 35%,#fffdf6,#e9e4d8 60%,#bdb6a6);box-shadow:0 0 1px rgb(0 0 0/.4)}
.gt-fb .gt-inlay-pair{display:flex;flex-direction:column;gap:6.5em}
@keyframes gt-pop{from{transform:scale(.7)}to{transform:scale(1)}}
@media (prefers-reduced-motion:no-preference){.gt-fb .guitar .finger:has(> [data-role="played"]){animation:gt-pop .16s ease-out}}
`;

export type FretboardProps = {
  capo: number;
  /** Window in REAL frets (toPhysical of the tab window). */
  window: FretWindow;
  /** Notes sounding now, TAB frets. */
  notes: readonly TabNote[];
  /** Current chord shape (TAB frets), drawn as a ghost. */
  shape?: ChordShape | null;
  /** Previous event's notes, drawn faintly. */
  prev?: readonly TabNote[];
  /** Open-string MIDI, high e first. */
  openMidi?: readonly number[];
  flats?: boolean;
  className?: string;
  /** Overlays (e.g. the count-in) drawn over the board. */
  children?: ReactNode;
};

export function Fretboard({
  capo,
  window: win,
  notes,
  shape,
  prev = [],
  openMidi = OPEN_MIDI,
  flats = false,
  className,
  children,
}: FretboardProps) {
  const themeName = useGuitarTheme();
  const theme = GUITAR_THEMES[themeName];
  const uid = "gtfb" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const frets = guitarFrets(win, capo);
  const { strings, roles } = computeFingering(shape, notes, capo, prev);
  const slideStrings = new Set(notes.filter((n) => n.slide).map((n) => n.s));
  const bends = new Map(notes.filter((n) => n.bend && !n.mute).map((n) => [n.s, n.bend!]));
  const names = flats ? FLAT_NAMES : SHARP_NAMES;

  const showCapo = capo > 0 && frets.from === capo;
  const cols = Array.from({ length: frets.amount + 1 }, (_, i) => frets.from + i);
  // With the capo at the nut, its column is the clamp itself, so it's narrower than a fret space.
  const grows = cols.map((f, i) => (i === 0 && showCapo ? 0.62 * columnGrow(f) : columnGrow(f)));
  const sum = grows.reduce((a, b) => a + b, 0);
  const growCss =
    grows
      .map((g, i) => {
        const v = ((g / sum) * 100).toFixed(3);
        return `#${uid} .guitar .fretboard>.fret:nth-child(${i + 1}),#${uid} .guitar .frame>.fret:nth-child(${i + 1}),#${uid} .guitar .string .frets>.fret:nth-child(${i + 2}){flex-grow:${v}}`;
      })
      .join("\n") +
    (showCapo
      ? `\n#${uid} .guitar .frame>.fret:nth-child(1) .counter{visibility:hidden}#${uid} .guitar .fretboard>.fret:nth-child(1)::before{display:none}`
      : "");
  const capoEdge = (grows[0] / sum) * 100; // % of the board width where the capo column ends

  const renderFinger = (string: number, fret: number) => {
    const midi = (openMidi[string] ?? OPEN_MIDI[string]) + fret;
    return (
      <span className="gt-note" data-role={roles[string] ?? "ghost"}>
        {slideStrings.has(string) && roles[string] === "played" ? "↗" : ""}
        {names[((midi % 12) + 12) % 12]}
        {bends.has(string) && roles[string] === "played" ? <BendMark bend={bends.get(string)!} /> : null}
      </span>
    );
  };

  return (
    <div
      id={uid}
      className={cn("gt-fb relative grid grid-cols-[1.8em_minmax(0,1fr)] pt-[0.9em] text-[9px]", className)}
      style={{ ["--gt-nut" as string]: theme.nut.color }}
    >
      <style>{BASE_CSS + growCss}</style>
      {/* string names */}
      <div className="relative" aria-hidden>
        {STRING_NAMES.map((n, s) => (
          <span key={s} className="absolute left-0 flex h-0 items-center" style={{ top: `${TOP + (s + 0.5) * ROW}em` }}>
            <span className="font-mono text-[1.25em] text-[var(--fb-label)]">{n}</span>
          </span>
        ))}
      </div>
      <div className="relative">
        <Guitar id={`${uid}-guitar`} strings={strings} frets={frets} theme={theme} renderFinger={renderFinger} />
        {showCapo ? <Capo width={capoEdge} capo={capo} /> : null}
        {children}
      </div>
    </div>
  );
}

/** "↑½" for a bend of one semitone, "↑full↓" for a whole-tone bend that is released. */
export function bendText(bend: { amount: number; release?: boolean }): string {
  return `↑${bendLabel(bend.amount)}${bend.release ? "↓" : ""}`;
}

function BendMark({ bend }: { bend: { amount: number; release?: boolean } }) {
  const what = `bend ${bendLabel(bend.amount)}${bend.release ? " and release" : ""}`;
  return (
    <sup className="gt-bend" data-testid="bend-label" title={what} aria-label={what}>
      {bendText(bend)}
    </sup>
  );
}

/**
 * The capo, acting as the nut: a padded clamp filling the capo column across all six strings
 * (rubber pad with a chrome bar over it), with "capo N" where that column's fret number would be.
 * Open-string fingers (z-index 2) sit on top of it.
 */
function Capo({ width, capo }: { width: number; capo: number }) {
  return (
    <div
      aria-hidden
      data-testid="capo"
      className="pointer-events-none absolute top-0 bottom-0 left-0 z-[1]"
      style={{ width: `${width}%` }}
    >
      <div className="absolute inset-x-0" style={{ top: `${TOP - 0.6}em`, height: `${6 * ROW + 0.9}em` }}>
        {/* rubber pad */}
        <div className="absolute inset-y-0 left-[6%] right-[2%] rounded-[0.9em] bg-[linear-gradient(90deg,#0d0d0f,#2b2b2f_30%,#1b1b1e_70%,#0b0b0d)] shadow-[0_3px_8px_rgb(0_0_0/0.55),inset_0_0_0_1px_rgb(255_255_255/0.06)]" />
        {/* chrome bar */}
        <div
          className="absolute top-[-0.7em] bottom-[-0.25em] left-[24%] right-[20%] rounded-[1em] shadow-[0_2px_4px_rgb(0_0_0/0.5),inset_0_0_0_1px_rgb(0_0_0/0.25)]"
          style={{ background: "linear-gradient(90deg,#4f545a,#c9ced3 18%,#f4f6f8 36%,#a9afb6 58%,#7d838a 78%,#3f4348)" }}
        />
        {/* tension screw at the top of the bar */}
        <div
          className="absolute top-[-1.2em] left-1/2 h-[0.9em] w-[1.6em] -translate-x-[40%] rounded-[0.35em] shadow-[0_1px_2px_rgb(0_0_0/0.5)]"
          style={{ background: "linear-gradient(90deg,#3f4348,#d9dde1 45%,#6f757c)" }}
        />
      </div>
      <span
        className="absolute inset-x-0 bottom-[-0.7em] flex h-[2em] items-center justify-center font-mono text-[1.15em] font-semibold whitespace-nowrap text-[var(--fb-label)]"
      >
        capo {capo}
      </span>
    </div>
  );
}

export default Fretboard;
