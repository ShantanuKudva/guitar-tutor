# Guitar Tutor design catalogue

This folder holds the design source of truth for every Guitar Tutor screen. Build each screen against its locked mock, then open the mock next to the live page and compare. Any difference is a defect.

Open `index.html` in a browser to see everything listed here.

## How to use

1. Before building a screen, open its locked mock and its primitives.
2. Take exact values from the mock, including layout, spacing, colours and motion.
3. After building, put the mock and the live page side by side.

A screen marked 🚧 gets mocked and locked before anyone writes code for it.

## Themes

`_shared/themes.css` defines all three themes with shadcn variable names, plus fretboard tokens (`--fb-*`) and the neck window. Select a theme with `<html data-gt="rosewood|practice|night" data-mode="light|dark">`. Night is dark only.

| Theme | Status | Mock |
|---|---|---|
| Rosewood, Practice room, Night | 🚧 | [`vibe.html`](vibe.html) |

## Screens

| Screen | Status | Mock | Notes |
|---|---|---|---|
| Flow: add a song, link to practice | 🚧 under review | [`pages/import-flow.html`](pages/import-flow.html) | 8 steps with who acts (You, Server, Claude), what happens behind each screen, an "Import fails" path, and the architecture |
| Library › Find a song | 🚧 under review | [`pages/search.html`](pages/search.html) | Search box above the Library, results grouped by song with ranked version rows, "In library" and "needs an Ultimate Guitar account" states, the add flow in a side sheet (progress, then review), and the empty, searching, no results, offline and site unreachable states |
| Song › Play | 🚧 under review | [`pages/play.html`](pages/play.html) | Theme switcher, full-neck strip, 1:1 fretboard window, tab cursor, transport with tap tempo, back-to-original tempo, sound modes, count-in, synced lyric sheet, tutor sheet |
| Library | 🚧 under review | [`pages/library.html`](pages/library.html) | 12-column bento grid (same breakpoints as `src/components/shared/bento.tsx`). A tinted "Find a new song" panel for Ultimate Guitar, then "Your songs" with its own "Filter your songs" row (Acoustic/Electric, difficulty, technique chips). The newest song gets a wide featured card (span 8), the rest are span 4, span 6 from 700px, full width below. Empty, no-match and broken-card states sit in the grid |
| Song › Lesson | 🚧 not started | | |
| Song › Chords & map | 🚧 not started | | |
| Import | 🚧 not started | | URL / PDF / photo, live progress, preview, error and retry |

## Primitives

| Primitive | Status | Mock | Notes |
|---|---|---|---|
| Bento grid | 🚧 under review | [`pages/library.html`](pages/library.html) | `src/components/shared/bento.tsx`: `repeat(12, minmax(0, 1fr))`, gap 12px, `<Bento.Item span md>`, auto-fit mode for equal strips. Heights come from content. Items get `min-w-0` so content never pushes into the next cell |
| Page states | 🚧 under review | [`primitives/page-states.html`](primitives/page-states.html) | 404, 500, song can't be opened, broken song card, offline, Claude not signed in, rate limited, file too large, import failed, tutor unavailable. Includes the copy rules for error text |

## Shared code for mocks

- `_shared/music.js`: `GT.fretboard`, `GT.neck` and `GT.chord`, drawn in SVG from theme tokens
- `_shared/audio.js`: `GTAudio.pluck`, `click`, `glide` and `resume` (the v0 sound engine and a metronome)

## v0 reference

`v0-inherited/` is the original single-page practice tool, kept for behaviour reference: the riff trainer, play-along and sound engine. It contains a copyrighted tab transcription, so it's git-ignored and only exists on the machine it was made on. The mocks use the original demo study instead.
