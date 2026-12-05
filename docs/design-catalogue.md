# Design catalogue

The `catalogue/` folder holds a static HTML mock for each Guitar Tutor screen. A locked mock is the source of truth for that screen's layout, copy, spacing, colours and motion. In this project "catalogue" always means the design catalogue. The songs page is the Library.

Open `catalogue/index.html` in a browser to see every mock. The mocks need no build step.

## Workflow

Every screen goes through four steps.

1. **Mock.** Write the screen as a plain HTML page in `catalogue/pages/`. Use the shared theme tokens and drawing helpers so it looks like the real app. Interactive parts should work, so you can judge timing and motion.
2. **Lock.** Review the mock in all three themes, at desktop and phone widths. When it's right, change its status in `CATALOGUE.md` from 🚧 to 🔒. No code gets written for a screen until its mock is locked.
3. **Build.** Build the React screen from the locked mock. Take exact values from it: class sizes, gaps, radii, colours, copy and transitions.
4. **Compare.** Open the mock and the live page side by side, in the same theme and at the same width. Any difference is a defect. Fix the code, or change and re-lock the mock if the mock was wrong.

## Folder layout

```
catalogue/
  CATALOGUE.md        manifest: every screen, its status and its mock
  index.html          visual index linking every mock
  vibe.html           the three themes side by side
  _shared/
    themes.css        theme tokens for every mock
    music.js          GT.fretboard, GT.neck and GT.chord SVG helpers
    audio.js          GTAudio.pluck, click, glide and resume
  pages/
    play.html         Song › Play: stage, transport, lyric sheet, tutor sheet
    import-flow.html  Add a song: every step from link to practice, the failure path, and the architecture
  v0-inherited/       the original single-page practice tool, local only
```

`v0-inherited/` holds the practice page Guitar Tutor started from. It contains a copyrighted tab transcription, so git ignores it and it only exists on the machine it was made on. The mocks use the original "Capo Study No. 1" instead.

## Themes and tokens

`_shared/themes.css` defines the three themes with shadcn variable names. `src/app/globals.css` copies the same values, so the mocks and the app match.

A page picks its theme with two attributes on `<html>`:

```html
<html data-gt="rosewood" data-mode="light">
```

| `data-gt` | Theme | Modes | Display font |
|---|---|---|---|
| `rosewood` | Rosewood, warm with brass accents and a rosewood board. The default. | light, dark | Bricolage Grotesque |
| `practice` | Practice room, stock shadcn neutral with a maple board | light, dark | Geist |
| `night` | Night, ink blue with glowing amber notes | dark only | Instrument Sans |

Body text uses Geist and code uses Geist Mono in every theme.

The tokens fall into four groups:

- shadcn variables: `--background`, `--foreground`, `--card`, `--muted`, `--muted-foreground`, `--border`, `--primary`, `--primary-foreground`, `--secondary`, `--ring`, `--radius`
- fretboard: `--fb-wood`, `--fb-inlay`, `--fb-fret`, `--fb-string`, `--fb-capo`, `--fb-label`, `--fb-note`, `--fb-note-ring`, `--fb-note-ink`, `--fb-ghost`
- chord diagrams: `--cd-line`, `--cd-nut`
- other: `--neck-window` for the box on the neck strip, `--highlight` for the current lyric line, `--font-display` for headings

In the app, the theme switcher in the top bar sets `data-gt` and `data-mode` and saves them to `localStorage` under `gt-theme` and `gt-mode`. An inline script in `src/app/layout.tsx` applies the saved values before first paint. The light/dark button is disabled on Night.

## Adding a screen

1. Copy an existing page in `catalogue/pages/` as a starting point. Keep the `<html data-gt data-mode>` attributes, the Google Fonts link and `<link rel="stylesheet" href="../_shared/themes.css">`.
2. Use only theme tokens for colour. Never hard-code a colour that a token covers.
3. Load `../_shared/music.js` for fretboards, the neck strip and chord diagrams, and `../_shared/audio.js` if the screen makes sound.
4. Add a theme switcher to the page so reviewers can check all three themes.
5. Use the demo song or made-up data. Never paste tabs or lyrics from another site into a mock.
6. Add a row to the Screens table in `CATALOGUE.md` with status 🚧 and a link to the mock, and add a link in `index.html`.
7. Review it, then mark it 🔒.
8. Build it and compare it with the mock as described above.
