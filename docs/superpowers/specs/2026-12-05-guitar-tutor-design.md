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
    library.html
    song.html           Practice, Lesson and Play-along tabs, plus the chat sheet
    import.html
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
- `sections`: each has `name` (Verse, Chorus…), an optional `riffId`, and `lines`. Each line has its `chords` (name and character position) and its `lyric`.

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
- **Practice**: the riff trainer, chord shapes and song map, ported from v0
- **Lesson**: `lesson.md` rendered, with a "Regenerate" button
- **Play-along**: chords over lyrics with the current chord and its words highlighted, a big current-chord diagram, a next-chord preview, beat dots, tempo, bars per line, strum and click

An "Ask the tutor" button opens the chat in a `Sheet`.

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

"Here Without You" ships as a hand-written `song.json` with chords, riffs and sections but no lyrics, in `seed/songs/here-without-you/`. On first run it gets copied into `data/`. Importing the Ultimate Guitar URL through the app adds the lyrics.

## Out of scope for v1

- electric guitar features
- pasted-text import
- Guitar Pro and MusicXML import
- hosting, accounts and sync
- audio playback of the original recording
