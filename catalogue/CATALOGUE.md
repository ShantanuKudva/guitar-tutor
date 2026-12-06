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
| Song › Play | 🚧 under review | [`pages/play.html`](pages/play.html) | Theme switcher, full-neck strip, 1:1 fretboard window, tab cursor, transport with tap tempo, back-to-original tempo, sound modes, count-in, synced lyric sheet, tutor sheet |
| Song › Play › Synced to recording | 🚧 under review | [`pages/sync.html`](pages/sync.html) | States: not synced ("Auto-sync from YouTube" in the transport), Auto-sync open (slot for the Auto-sync panel under the stage), synced (badge, Follow recording timing switch, Clear sync, button reads "Re-sync from YouTube") |
| Song › Play › Auto-sync panel | 🚧 under review | [`pages/autosync.html`](pages/autosync.html) | Inside of the Auto-sync panel: YouTube link with up to three suggested recordings, live steps (download, separate vocals, words, beat, matching) with first-run model download and "Still working…", drift report (summary, per-line app → record, drift chip, snapped to beat, match, flagged rows, instrumental lines placed by the music, "Use the record's tempo"), Accept / Discard, failed with Try again, accepted |
| Song › Chords & map › Fix rhythm from recording | 🚧 under review | [`pages/rhythm.html`](pages/rhythm.html) | Card shown when the song has a sync: "Fix rhythm from recording", live steps (separate guitar, find notes, fit bars), report with per-bar dot timelines (now vs record on 16 steps), changed bars highlighted, low-confidence bars flagged and left as written, Accept / Discard, "Undo last fix", needs-sync error |
| Song › Chords & map › Fit structure to recording | 🚧 under review | [`pages/structure.html`](pages/structure.html) | Card above the rhythm card, shown when the song has a sync: "Fit structure to recording", live steps (read sync, measure bars, plan edits), summary with synced-playback cuts and holds now vs after, per-line table (sheet → record bars, change chip, how sure, flagged rows with the reason), Accept / Discard, shared "Undo last fix", needs-sync error |
| Library | 🚧 not started | | Search, Acoustic/Electric, category chips, difficulty, song cards |
| Song › Lesson | 🚧 not started | | |
| Song › Chords & map | 🚧 not started | | |
| Import | 🚧 not started | | URL / PDF / photo, live progress, preview, error and retry |

## Primitives

| Primitive | Status | Mock | Notes |
|---|---|---|---|
| Page states | 🚧 under review | [`primitives/page-states.html`](primitives/page-states.html) | 404, 500, song can't be opened, broken song card, offline, Claude not signed in, rate limited, file too large, import failed, tutor unavailable. Includes the copy rules for error text |

## Shared code for mocks

- `_shared/music.js`: `GT.fretboard`, `GT.neck` and `GT.chord`, drawn in SVG from theme tokens
- `_shared/audio.js`: `GTAudio.pluck`, `click`, `glide` and `resume` (the v0 sound engine and a metronome)

## v0 reference

`v0-inherited/` is the original single-page practice tool, kept for behaviour reference: the riff trainer, play-along and sound engine. It contains a copyrighted tab transcription, so it's git-ignored and only exists on the machine it was made on. The mocks use the original demo study instead.
