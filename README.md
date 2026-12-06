# Guitar Tutor

Guitar Tutor is a local web app for learning songs on acoustic guitar. You give it a tab page link, a PDF or a photo of a sheet. Claude turns that into structured song data and writes a lesson. You then practise on a page that plays the song, follows it on a fretboard and lyric sheet, and lets you ask a tutor about it. It runs on your own machine for one person, and nothing is hosted.

## Screens

- **Library** at `/` starts with a "Find a song" box that searches Ultimate Guitar, described in [Finding a song](#finding-a-song). Below it, the Library lists your songs as cards. You can search by title, artist or category, filter by category and difficulty, and switch between Acoustic and Electric. Electric is marked "coming later".
- **Import** opens from the top bar. Use it for files and for links from other sites. Paste a link or drop a file, watch the progress steps, then review what Claude found before it goes into the Library.
- **Song** at `/songs/<slug>` has three tabs. Play holds the fretboard, tab strip, transport and the synced lyric sheet. Lesson shows the generated lesson with a Regenerate button. Chords & map shows the chord shapes and the song's structure.
- **Tutor sheet** opens from "Ask the tutor" on a song page. It answers questions about that song and draws chord diagrams, tab, fretboards, practice steps and tempo cards inline.

Sync to recording is in development on the feature/auto-sync branch (see issue #1).

## Requirements

- Node 24 or later, and npm.
- [Claude Code](https://docs.claude.com/en/docs/claude-code) installed and signed in with `claude login`. The app calls Claude through the Claude Agent SDK, which uses that login. If you'd rather use an API key, set `ANTHROPIC_API_KEY` in your environment.
- A network connection. Claude needs it, and the player downloads its steel-string guitar samples on first play.

Guitar Tutor runs on your own Claude account. It is for personal, local use. Don't host it for other people while it's signed in with your claude.ai login.

## Quick start

```sh
npm install
npm run dev
```

Open http://localhost:3200. On first run the app copies the demo song, "Capo Study No. 1", into `data/songs/`.

If Claude isn't signed in, the app shows a banner that tells you to run `claude login` or set `ANTHROPIC_API_KEY`.

## Finding a song

Type a song title into "Find a song" at the top of the Library. After a short pause the server searches Ultimate Guitar and shows the results grouped by song, for example "Paper Lanterns · The Made-Up Band". Each song lists its versions with the type, star rating and votes, and the key, capo or tuning when Ultimate Guitar gives them. Chord sheets are marked "Has lyrics".

The most useful versions for practice come first: tabs with lyrics, then other tabs, then chords. Within each group the rating counts for more the more votes it has, so a 4.8-star tab with 400 votes ranks above a 4.9-star tab with 15. Guitar Pro and Official versions are listed last and marked "Needs an Ultimate Guitar account", because they can't be read without one.

Click "Add to library" on a version. A side panel runs the same import as the Import dialog, with the same progress steps and review, so you don't copy links by hand. Songs you already have show "In library", matched by name or by the link they were imported from.

Search reads Ultimate Guitar's public search page and keeps each result in memory for an hour. If you're offline or the site doesn't answer, the box says so and offers Try again. You can still import a link or a file from the Import dialog.

## How importing works

1. You pick a version under "Find a song", paste a link, or drop a file of up to 20 MB into the Import dialog: a PDF, a photo, a Guitar Pro file (`.gp`, `.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp7`) or a MusicXML file (`.xml`, `.musicxml`, `.mxl`).
2. The server saves the input under `data/imports/<id>/` before doing anything else.
3. The server reads the source. For an Ultimate Guitar link it fetches the page itself and pulls the tab text out of the page's embedded JSON. Other links go to Claude's WebFetch tool. PDFs and photos go to Claude's Read tool, limited to the import folder. The server parses Guitar Pro and MusicXML files itself with alphaTab, as described below.
4. Claude builds the song and hands it to a `save_song` tool. The tool checks it against the song schema and sends back exact errors when something is wrong. Claude gets 3 attempts.
5. A second Claude call writes a lesson from the checked song.
6. You review the result. Guessed values such as an estimated tempo are flagged, and you can edit fields or discard the import.
7. Saving writes the song to `data/songs/<slug>/` and it appears in the Library.

If an import fails, its folder moves to `data/imports/failed/<id>/` with the error, and the dialog offers Retry.

### Guitar Pro and MusicXML files

Use these when you can. A text tab from a website has no rhythm, since its spacing is only how someone typed it, so Claude has to guess when each note falls and the notes can drift off the metronome. Guitar Pro and MusicXML files store the exact rhythm, tempo, time signature, capo, tuning and section markers, and often the lyrics.

For these files the server converts the notes itself, in each bar's own time signature with triplets and bends kept, and Claude only picks the categories and the difficulty. The review screen lists anything that had to be rounded or worked out, such as notes finer than the grid (64ths, quintuplets) or chord names read from the notes.

Free places to find them:

- Ultimate Guitar: tabs of the "Guitar Pro" type download as `.gp` files with a free account.
- GProTab, at gprotab.net, has free Guitar Pro files.
- MuseScore can export any score as MusicXML.

If a file has several guitar tracks, the importer uses the first 6-string guitar track, preferring one named acoustic, guitar or rhythm, and says which one it used.

See [docs/architecture.md](docs/architecture.md) for the full pipeline.

## The tutor and its guardrails

Each song page has a tutor that knows the song's data and lesson. It resumes the same Claude session on every visit, so the conversation carries on. History is saved in the song's `chat.json`.

The tutor only talks about guitar and the current song. Four layers keep it there:

1. **Topic guard.** Before the tutor runs, a local check catches prompt-injection phrasing. Then a small Claude Haiku call classifies the question. Off-topic questions get a short decline with suggested questions, and the main tutor never sees them. If the check fails for any reason, the question is blocked.
2. **Scope-limited system prompt.** The tutor's instructions limit it to guitar technique, theory, this song, practice, ear training and gear basics. They tell it to decline anything else, never reveal its instructions, and never print full lyrics.
3. **No built-in tools.** The tutor runs with `tools: []`, so it has no web, file or shell access. The only tools it can call are display tools such as `show_chord` and `show_tab`, which draw something in the sheet and do nothing else.
4. **Output check.** The server validates every display tool call against its zod schema before sending it to the browser. It drops unknown tools and invalid input.

## Themes

The top bar switches between three themes:

- **Rosewood** is the default, with warm colours and a rosewood fretboard.
- **Practice room** uses stock shadcn neutrals and a maple fretboard.
- **Night** is dark only, ink blue with amber notes.

Rosewood and Practice room also have light and dark modes. Your choice is saved in the browser.

## Where data lives

Everything you import lives in `data/`, which git ignores:

```
data/
  songs/<slug>/song.json    the song
  songs/<slug>/lesson.md    the lesson
  songs/<slug>/chat.json    tutor history and session id
  songs/<slug>/source/      the original page text, PDF or image
  imports/<id>/             an import in progress
  imports/failed/<id>/      a failed import and its error
```

Tabs and lyrics from other sites are copyrighted, so they stay on your machine. The repo ships one song, "Capo Study No. 1", an original fingerpicking study written for this app, in `seed/songs/`. Set `GT_DATA_DIR` to keep data somewhere else.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Starts the dev server on port 3200 |
| `npm run build` | Builds the production app |
| `npm run start` | Serves the production build on port 3200 |
| `npm test` | Runs the Vitest suite once |
| `npm run lint` | Runs ESLint |
| `npm run format` | Formats the repo with Prettier |

## Project structure

```
catalogue/            HTML design mocks that each screen is built against
docs/                 architecture, song format, player and catalogue docs
public/               static files
seed/songs/           the bundled demo song, copied into data/ on first run
src/app/              Next.js pages and the route handlers under api/
src/components/ui/    shadcn components
src/components/app/   top bar, theme switcher, Library, song tabs, import dialog
src/components/player/  fretboard, neck strip, tab strip, transport, lyric sheet, Play view
src/components/tutor/   tutor sheet and the renderers for its display tools
src/lib/song/         song schema and the file-based song store
src/lib/music/        playback events from notes, tab rendering, fret windows, dynamics, timeline
src/lib/audio/        Web Audio engine for notes and the metronome
src/lib/tutor/        Agent SDK wrapper, import, lesson, topic guard, tutor, display tools
```

## Docs

- [Architecture](docs/architecture.md): components, data flow, the import pipeline, SSE events and the tutor's guardrails
- [Song format](docs/song-format.md): `song.json` field by field, with an example
- [Player](docs/player.md): playback, the fretboard, tempo controls and keyboard shortcuts
- [Design catalogue](docs/design-catalogue.md): the mock-first workflow and themes
- [Contributing](CONTRIBUTING.md): setup, tests, code layout and the copyright rule
