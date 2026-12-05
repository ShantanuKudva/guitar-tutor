# Guitar Tutor design

Date: 2026-12-05
Status: approved in brainstorming, waiting on spec review

## Goal

Guitar Tutor is a personal app for learning songs on guitar. You import a song from a tab page URL, a PDF, or a photo of a sheet. Claude turns it into structured song data and writes a lesson. The app then gives you an interactive practice page and a tutor you can ask questions about that song.

It runs on one Mac, for one person. Nothing is hosted.

The first version covers acoustic guitar. Electric shows in the UI as "coming later" and has no features yet.

## Where this starts

The repo holds a single-page practice tool for "Here Without You" (`index.html`, `styles.css`, `app.js`). It has a riff trainer with a fretboard and tab cursor, a play-along view, chord diagrams, a song map, and a Karplus–Strong sound engine. That page becomes the v0 reference in the design catalogue, and its logic gets ported into the new app.

## Decisions

| Topic | Decision |
|---|---|
| Who explains songs | Claude, through the Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`) |
| Auth | The Claude Code login on this Mac. `ANTHROPIC_API_KEY` is an optional fallback. The claude.ai login is for personal local use only, so the app is never offered to other people with it. |
| Where it runs | localhost, one user |
| Import sources in v1 | Tab page URL, PDF, photo. Pasted text and Guitar Pro / MusicXML are out of scope for v1. |
| Explanations | A generated lesson per song, plus a chat with the tutor on each song page |
| Stack | Same as hawksecure `services/ui`: Next.js 16, React 19, TypeScript, Tailwind v4, shadcn (`radix-nova` style, `radix-ui` package), lucide icons, TanStack Query, zod, Vitest, Testing Library, Prettier, ESLint |
| Song storage | Files under `data/songs/<slug>/`. `data/` is git-ignored because imported tabs and lyrics are copyrighted. |
| Design process | A design catalogue like hawksecure's: HTML mocks are locked before building, and the build is checked against them |
| Naming | The songs home page is the **Library**. "Catalogue" means only the design catalogue. |
| Themes | Three themes you switch in the top bar: **Rosewood** (warm, brass, rosewood board), **Practice room** (stock shadcn neutral, maple board) and **Night** (dark only, ink blue, glowing amber notes). Rosewood and Practice room also have light and dark. The choice is saved in the browser. |
| Song page layout | Practice and Play-along merge into one **Play** view: the fretboard on top, the synced lyric sheet below. The tutor chat is the only side sheet. |

## Design catalogue

The repo keeps a `catalogue/` folder modelled on hawksecure `services/ui/catalogue`.

```
catalogue/
  CATALOGUE.md          manifest: every surface, its status (🔒 locked or 🚧 pending), its mock
  index.html            visual index linking every mock
  v0-inherited/         the current Here Without You page, kept as-is for reference
  primitives/
    fretboard.html      capo, string labels, note dots, slide arrow, chord ghost
    chord-diagram.html  finger numbers, barre, muted and open strings
    tab-cursor.html     tab rows, chord labels, highlighted column, click-to-seek
    player-controls.html  play, step, tempo, loop, sound, count readout
  pages/
    play.html           the song page's Play view, theme switcher and tutor sheet
    library.html
    lesson.html
    import.html
  vibe.html             the three theme directions side by side
```

The process works like this. Before building a surface, open its locked mock and take exact values from it, including spacing, colours and motion. After building, open the mock next to the live page. Any difference counts as a defect. A surface marked 🚧 gets mocked and locked before any code is written for it.

## Data model

Each song is a folder:

```
data/songs/<slug>/
  song.json      structured song (schema below)
  lesson.md      generated lesson
  chat.json      tutor chat history and the Agent SDK session id
  source/        the original input: fetched HTML or text, PDF, or image
```

`song.json` is defined by a zod schema in `src/lib/song/schema.ts`. Everything that reads or writes songs uses it, including the import tool.

- `meta`: `title`, `artist`, `instrument` (`acoustic` | `electric`), `categories` (from `fingerpicking`, `strumming`, `arpeggios`, `riffs`, `percussive`, `chord-melody`), `difficulty` (1–5), `tuning` (6 strings, low to high), `capo` (fret number), `key`, `bpm`, `source` (URL or file name), `importedAt`
- `chords`: name to shape. A shape is `frets` (6 entries, `null` means muted), `fingers`, and an optional `barre`.
- `riffs`: each has `id`, `name`, `rows` (6 tab strings, high e first), `chords` (name and column), and `slots` (16th notes per chord, so chord changes land on beats).
- `sections`: each has `name` (Verse, Chorus…) and `lines`. Each line has its `chords` (name and character position), its `lyric`, and where it sits in the music: `riffId`, `pass` (which time through the song's riff order) and `fromSlot`/`toSlot`. That link lets the Play view keep the fretboard, the tab cursor and the lyric line on one timeline.
- `arrangement`: the order riffs are played in for the whole song. Each entry has a `riffId` and a `dynamic` (`pp`, `p`, `mp`, `mf`, `f`, `ff`), for example intro and verses `mp`, chorus `f`. The import agent sets dynamics from the source or from the song's structure.

Derived values stay out of the file. Note names, sounding pitch with the capo, and rhythm slots are computed in `src/lib/music/`.

## Pages

**Library** (`/`): a grid of song cards. Above it:
- search over title, artist and category
- an Acoustic / Electric switch (shadcn `Tabs`). Electric shows an `Empty` state that says it's coming later.
- category chips (`ToggleGroup`)
- a difficulty filter (`Select`)
- an "Import song" button

Each card shows title, artist, capo and key, plus category `Badge`s. Filtering runs on the client because the library is small.

**Song** (`/songs/[slug]`): a header with title, artist, tuning, capo and key, then `Tabs`:
- **Play**: the main practice view (below)
- **Lesson**: `lesson.md` rendered, with a "Regenerate" button
- **Chords & map**: chord shapes and the song map

An "Ask the tutor" button opens the chat in a `Sheet`.

**Play view** (mock: `catalogue/pages/play.html`, 🚧 until locked). A sticky stage holds, from top to bottom:
- a part picker: "Whole song (follows lyrics)" or one riff on its own, which loops
- the **full-neck strip**: all 15 frets, the riff's notes as faint dots, the current note bright, and a box showing which frets the big fretboard covers. Clicking the strip moves the box.
- the **fretboard**, drawn 1:1 so it never shrinks. It looks like a real neck: wood grain, nickel frets spaced by the equal-temperament rule, pearl inlays, a bone nut, wound bronze G/D/A/E strings and plain B/e. **Fret numbers are real frets.** The capo is drawn as a padded clamp with a lever on its fret, frets behind it are dimmed, and open strings light up on the capo with their sounding note. The tab still counts from the capo, and the stage shows both ("fret 3 (tab 2)"). Chord diagrams draw the capo across its fret and move the shape up with it ("Am shape · capo 1"). The fretboard uses the `react-guitar` package (the user's choice), with its note names and per-theme react-guitar themes. `frets.from` is set to the capo fret so its counters show real fret numbers, and a capo graphic is drawn over that first column. The neck strip and chord diagrams are custom SVG.
  - if the riff fits in frets 0–6, the board shows the nut, the capo and frets 1–5 (or up to the riff's highest fret)
  - if the riff spans 7 frets or fewer higher up, the board shows just that span
  - otherwise the board shows a 6-fret window that jumps to keep the current note in view
  - the current chord's shape is shaded, the last note fades, and a slide shows as an arrow
- the **tab strip** with its cursor, plus the current chord's diagram and the next chord's name
- the **transport**: previous, play/pause, next; **Tap** tempo (tap 4 times on the beat); a tempo slider (15–140 bpm); **0.25× / 0.5× / 0.75× / 1×** speed buttons measured from the song's bpm; **Back to {song bpm}**, which shows only when the tempo has changed; a sound switch with **Both / Notes / Click only / Mute** ("Click only" keeps the metronome and the moving fretboard so you play the notes yourself); a **Natural feel** switch (on by default; below); a **Count-in** switch that clicks one bar before playback starts; **Loop**; and the count readout ("2 &", bar number)

**Playback sound.** Notes are scheduled on the Web Audio clock one event ahead, and the screen follows. Dynamics work at two levels. Each arrangement entry's `dynamic` sets the overall volume (pp 0.5 up to ff 1.35, mf = 1). Within a bar, the downbeat is strongest, other beats a bit softer, and offbeats softest, with the thumb's bass notes slightly heavier. With Natural feel on, each note also gets a few milliseconds of timing drift, ±9% volume, ±4 cents of tuning, one of 4 recorded pluck variants, and a low-to-high roll when several strings sound together. A new note on a string cuts the previous note on that string. The metronome click is never humanised. Section labels and the stage show the current dynamic marking.

Below the stage the lyric sheet scrolls. Each line shows its chords over its words. The current line is highlighted, the current chord's words go bold, past lines fade, and the sheet scrolls to keep the current line in view. Clicking a line moves the player there. Keyboard: Space plays or pauses, ← and → step one note, T taps the tempo.

**Import** (`/import`, also opened as a `Dialog` from the Library): enter a URL or drop a PDF or image. Progress streams in as the agent works. You see a preview of the parsed song, then save it or discard it.

## Claude integration

The integration lives in `src/lib/tutor/`. It runs only on the server, in route handlers.

### Import

`importSong(input)`:

1. Saves the input to a temp folder.
2. For an `ultimate-guitar.com` URL, fetches the HTML on the server and pulls the tab text out of the page's `js-store` JSON (`data-content`). Plain WebFetch doesn't work here because the page renders the tab with JavaScript. The extracted text goes into the prompt.
3. Runs the Agent SDK `query()` with:
   - `allowedTools`: `WebFetch` (for URLs from other sites), `Read` (for the uploaded PDF or image, in the temp folder only), and the custom `save_song` tool
   - no Bash, Write or Edit
   - an in-process MCP server (`createSdkMcpServer`) that exposes `save_song`. Its input is the song zod schema. A call with invalid data returns the zod errors as the tool result so the agent can fix them. The agent gets up to 3 attempts.
   - a system prompt that explains the schema, the 16th-note slot rule, how to mark slides, and how to choose categories and difficulty
4. Runs a second `query()` that writes `lesson.md` from the saved `song.json`. The lesson covers difficulty, the techniques used, a breakdown by section, and a practice plan with tempo steps.
5. Streams progress events to the browser over SSE: fetching, reading, parsing, validating, writing the lesson, done or error.

### Tutor chat

`askTutor(slug, message)` runs `query()` with `song.json` and `lesson.md` as context. No tools are allowed. It resumes the song's Agent SDK session so the conversation carries on, and streams the reply. History goes to `chat.json`.

### Auth check

On startup and before each agent call, a cheap check confirms the SDK can authenticate. If it can't, the UI shows an `Alert` telling you to run `claude login` or set `ANTHROPIC_API_KEY`.

## Ported v0 logic

Ported into `src/lib/music/` and `src/components/player/`:

- the tab parser and the 16th-note slot quantiser
- the slide model: no re-pick, a playback-rate glide, the arrow on the fretboard
- the sound engine: Karplus–Strong, body filters and room reverb. One `AudioContext` lives in a React context.
- `Fretboard`, `TabView`, `ChordDiagram` and `PlayerControls` as SVG and React components that use the theme tokens
- the play-along chord-over-lyrics renderer and its timing heuristic

## Errors

- **Import fails** (network error, validation still failing after 3 tries, or an SDK error): the source file stays in a `data/imports/failed/<id>/` folder, the UI shows what went wrong, and a "Retry" button reruns the import.
- **`song.json` fails the schema on load**: the Library shows the card in an error state and doesn't crash.
- **Auth missing**: see the auth check above.
- **Agent call times out**: the stream reports a timeout, and you can retry.

## Testing

- **Vitest unit tests:** the Ultimate Guitar extractor (against a saved HTML fixture), the tab parser, the slot quantiser, the chord-line parser, the zod schema (good and bad songs), and the `save_song` validation path
- **Testing Library tests:** Library filtering, and the TabView cursor
- **Agent calls:** `query()` is mocked in tests. No test calls Claude.
- **Smoke test:** one Playwright run that opens the Library and the seeded song page

## Seed

The repo is public, so it never contains copyrighted tabs or lyrics. The app ships with **Capo Study No. 1**, an original fingerpicking study written for Guitar Tutor, in `seed/songs/capo-study-no-1/`. It uses capo 1, Am/F/G/C shapes, a slide, and *mp*/*f*/*mf* dynamics, so it exercises every player feature. On first run it gets copied into `data/`. Real songs, such as "Here Without You", come in through Import and stay in the git-ignored `data/` folder.

## Out of scope for v1

- electric guitar features
- pasted-text import
- Guitar Pro and MusicXML import
- hosting, accounts and sync
- audio playback of the original recording
