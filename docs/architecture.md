# Architecture

Guitar Tutor is one Next.js 16 App Router app. It runs on localhost for one person.

## Components

The app has four parts, and data moves between them in one direction.

**Browser pages.** The Library with its "Find a song" search, the song page with its Play, Lesson and Chords & map tabs, the Import dialog and the tutor sheet. They render in the browser. The Web Audio engine in `src/lib/audio/` also runs here.

**Route handlers** in `src/app/api/`. They are the only code that reads or writes `data/` or calls Claude.

| Route | What it does |
|---|---|
| `GET /api/search?q=` | Searches Ultimate Guitar by song title. Returns songs with ranked versions. See [Song search](#song-search). |
| `POST /api/import` | Starts an import from a multipart form with `url` or `file`. Returns `{ id }`. |
| `GET /api/import/[id]/events` | Streams import progress as server-sent events. |
| `POST /api/import/[id]/save` | Saves the reviewed song. Returns `{ slug }`. |
| `POST /api/songs/[slug]/lesson` | Writes a new `lesson.md` for a saved song. |
| `POST /api/songs/[slug]/tutor` | Sends one tutor message and streams the reply as server-sent events. |

Server components also read songs through `src/lib/song/store.ts` to render the Library and song pages.

**Song format.** `song.json` is format version 3: each riff stores its notes as data (`{ slot, string, fret }`), not tab text, with `slot` counted in ticks (24 to a quarter note), and the song has a time signature that a riff may override. `SongSchema` runs `migrateSong()` (in `src/lib/song/migrate.ts`) before validating. A version 2 file (16th-note slots in 4/4) is converted on read by multiplying every slot by 6, and a version 1 file with tab rows first goes through the parser it was always played with; the next save writes version 3. In `src/lib/music/`, `riffEvents()` and `parseRiff()` group a riff's notes into playback events by tick, `meter.ts` holds the bar, pulse, count and strum rules, and `renderTab()` draws the tab text the player and the tutor show.

**`src/lib/`** holds the shared code.

- `song/schema.ts` is the zod `SongSchema`. Everything that reads or writes a song goes through it. See [song-format.md](song-format.md).
- `song/store.ts` reads and writes the folders under `data/`, copies the seed song on first run, and moves import folders.
- `music/` parses tab into timed events and computes note names, fret windows, dynamics and the song timeline.
- `search/` reads Ultimate Guitar search results. `ug-search.ts` parses and ranks them, `cache.ts` keeps them in memory for an hour, and `types.ts` holds the shapes the browser uses.
- `tutor/` wraps the Claude Agent SDK. `agent.ts` runs a query and maps SDK messages to simple events. `ug.ts` extracts Ultimate Guitar pages. `jobs.ts` tracks imports in memory. `lesson.ts`, `guard.ts`, `prompts.ts` and `ui-tools.ts` hold the lesson writer, topic guard, prompts and display tools.

**`data/`** holds every song and import. Git ignores it. The root is `GT_DATA_DIR` if set, otherwise `./data`.

```
data/
  .seeded                   written after the first seed copy
  songs/<slug>/song.json
  songs/<slug>/lesson.md
  songs/<slug>/chat.json    { sessionId, messages }
  songs/<slug>/source/
  imports/<id>/             an import in progress
  imports/failed/<id>/      a failed import, plus error.txt
```

Sync to recording is in development on the feature/auto-sync branch (see issue #1).

On first run `ensureSeeded()` copies `seed/songs/*` into `data/songs/` and writes `.seeded`. A seed song you delete doesn't come back.

## Song search

The "Find a song" box at the top of the Library (`SongSearch`) waits 350 ms after you stop typing, then calls `GET /api/search?q=` once the text has at least two letters.

1. **Fetch.** The route trims the query and checks the in-memory cache, keyed by the lowercased query and kept for an hour. On a miss it fetches `https://www.ultimate-guitar.com/search.php?search_type=title&value=<q>` with a browser user agent and a 10 second timeout.
2. **Parse.** `parseUgSearch()` decodes the page's `.js-store` JSON with the same `readStore()` the tab reader uses. It reads the rows in `store.page.data.results`, the total in `results_count` and the page count in `pagination.total`. Only the first page is read.
3. **Keep guitar versions.** A row's `type` decides its kind: `Tabs` is a tab, `Chords` is chords, `Pro` is Guitar Pro and `Official` is official. The parser drops bass, ukulele, power, video and drum versions, and rows with no `type`, which are adverts for Ultimate Guitar's app. From each row it keeps `id`, `tab_url`, `version`, `rating`, `votes`, `tonality_name` as the key, `difficulty` and `part`, plus `capo` and `tuning` if a row has them. It marks Guitar Pro, Official and any row whose `tab_access_type` isn't `public` as paywalled.
4. **Lyrics.** The results don't say whether a tab has lyrics. Chord sheets are lyrics with chords above them, so chords count as having lyrics. A tab counts only if a `has_lyrics` field says so. Otherwise the flag stays unknown and the page shows nothing.
5. **Group and rank.** The parser groups rows by artist and title and keeps Ultimate Guitar's order for the songs. Each song also gets the slug `slugify()` would give it. It sorts versions by tier first: tabs with lyrics, then tabs, then chords, then paywalled versions. Within a tier the order is a Bayesian average, `(rating × votes + 3 × 25) / (votes + 25)`, which weights the rating by its votes. Ties go to more votes, then the lower version number.

The browser marks a song "In library" when a saved song has the same slug, and a version "In library" when a saved song was imported from the same link, ignoring `www.`, the query and a trailing slash. "Add to library" opens `ImportSheet`, which posts the version's link to `POST /api/import` and then shows `ImportRun`: the same progress, failure and review screens the Import dialog uses. Closing the sheet while an import runs or waits for review discards it.

Errors use the usual `{ error, code }` shape. A query under two letters or over 100 characters gets `invalid_input` (400). If Ultimate Guitar can't be reached, returns an error status, or sends a page without readable results data, the route answers `upstream_failed` (502) and logs the cause. Those failures aren't cached. A page with no results returns an empty `songs` list, and the browser shows "No songs found". When the browser is offline, the box shows the offline message.

## Import pipeline

An import is a job in an in-memory map in `src/lib/tutor/jobs.ts`. The map lives on `globalThis`, so it survives dev hot reloads. The map drops finished jobs after an hour. Their files stay on disk.

1. **Save.** `POST /api/import` creates a 12-character job id and writes the input to `data/imports/<id>/` before anything else runs. A link is saved as text. A file keeps its bytes. Files up to 20 MB are accepted: PDF, JPG, PNG and HEIC, Guitar Pro (`.gp`, `.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp7`) and MusicXML (`.xml`, `.musicxml`, `.mxl`).
2. **Read.** The server picks a reader for the source.
   - For an `ultimate-guitar.com` link, the server fetches the page itself. `extractUltimateGuitar()` finds the `.js-store` element, decodes its `data-content` JSON, and reads `store.page.data.tab_view.wiki_tab.content` plus the title, artist, capo, tuning and key. A plain web fetch gets an empty page because the site draws the tab with JavaScript. The extracted text goes into the prompt, and Claude gets no built-in tools.
   - Any other link goes to Claude with the `WebFetch` tool.
   - A PDF or image goes to Claude with the `Read` tool. The query's `cwd` is the job folder.
   - A Guitar Pro or MusicXML file takes its own path, described in [Guitar Pro and MusicXML path](#guitar-pro-and-musicxml-path). The server reads and builds the song itself.
3. **Build.** Claude runs with an in-process MCP server named `gt` that exposes one tool, `save_song`. Its input is `{ song }`. The handler validates the song with `SongSchema.safeParse`. On failure it returns the formatted errors as an `isError` result, one per line, for example `riffs[2].length: length 120 is not a whole number of 4/4 bars`. Claude fixes exactly those problems and calls again. It gets at most 3 attempts. The system prompt in `importSystemPrompt()` explains the schema, how to write each note as `{ slot, string, fret }` in ticks (24 to a quarter note, 96 to a 4/4 bar), how to choose the meter and the feel from the tab and from what Claude knows of the song, how to read a text tab's rhythm into ticks with triplets kept, how to write slides and bends, and how to pick categories, difficulty and dynamics. The handler sorts each riff's notes first, and a song sent as version 2, or the old way with tab `rows`, is migrated by `migrateSong()` (see [song-format.md](song-format.md#migration-from-v1-and-v2)).
4. **Lesson.** `writeLesson()` runs a second query with no tools. It reads the checked song, not the raw tab, so the lesson always matches what the player shows. The lesson has three sections: Techniques, Section by section, and Practice plan with a tempo on every step.
5. **Draft.** The job emits a `draft` event with the song, the lesson and any warnings. Nothing is in the Library yet.
6. **Review.** The browser shows the draft. Fields Claude guessed are listed in `meta.estimated` and shown as flags. You can edit them or discard the import.
7. **Save.** `POST /api/import/[id]/save` validates the edited song against the same schema, writes `song.json` and `lesson.md` to `data/songs/<slug>/`, and moves the import folder to `source/`. The slug comes from `slugify(title, artist)`.

### Guitar Pro and MusicXML path

`runImport()` checks the file name with `isScoreFile()` from `src/lib/import/guitarpro.ts`. A match skips the agent build and runs these steps instead:

1. **Read** ("Reading the Guitar Pro file" or "Reading the MusicXML file"). `loadScore()` parses the bytes with alphaTab's `ScoreLoader.loadScoreFromBytes()` on the server. The step detail names the track, bar count, tempo and time signature, for example `Acoustic Guitar · 4 bars · 80 bpm · 4/4`. A file alphaTab can't read fails here, and the error is not retryable.
2. **Build.** `convertScore()` turns the score into a song whose notes sit on ticks in each bar's own time signature, with triplets kept exact and bends read from the file, with no Claude call for the music. The rules are in [song-format.md](song-format.md#guitar-pro-and-musicxml-imports). Then `pickCategories()` makes one short Claude call that only picks the categories and the difficulty. It sends a compact summary with tempo, chords, note density and the first riff's tab, but no lyrics. If that call fails, the importer keeps its own guess and adds a warning.
3. **Lesson** and **Draft** run as for every other import. The warnings list what was rounded or worked out, and which track was used when the file has more than one. With several tracks, the draft also carries `track`, which the review screen shows next to the source.

If a step fails, the import folder moves to `data/imports/failed/<id>/` with an `error.txt`, and the job emits an `error` event. Retry runs the import again from the saved source. An auth failure shows the sign-in message instead.

```mermaid
flowchart TD
    A[Import dialog or Find a song] -->|POST /api/import| B[Save input to data/imports/id/]
    B --> C{Source type}
    C -->|ultimate-guitar.com link| D[Server fetch + extractUltimateGuitar]
    C -->|other link| E[Claude reads it with WebFetch]
    C -->|PDF or image| F[Claude reads it with Read]
    D --> G[Claude builds the song]
    E --> G
    F --> G
    G -->|save_song| H{SongSchema.safeParse}
    H -->|errors, attempts left| G
    H -->|still invalid after 3 attempts| X[Move to data/imports/failed/id/]
    H -->|valid| I[writeLesson: second Claude call]
    I --> J[draft event over SSE]
    J --> K[You review and edit]
    K -->|POST /api/import/id/save| L[Validate again]
    L --> M[data/songs/slug/ and the Library]
    K -->|Discard| N[Import dropped]
```

## SSE event formats

Both streams send one JSON object per event as `data: <json>` followed by a blank line.

### Import events

`GET /api/import/[id]/events` first replays every event the job has emitted so far, then sends new ones as they happen. The stream closes after `done` or `error`.

```ts
type ImportEvent =
  | { type: "step"; step: "save" | "read" | "build" | "lesson";
      status: "running" | "ok" | "warn" | "error";
      label: string; detail?: string; ms?: number }
  | { type: "draft"; song: Song; lesson: string; warnings: string[]; track?: string }
  | { type: "error"; message: string; retryable: boolean }
  | { type: "done" };
```

A step usually appears twice, once as `running` and once with its final status. `detail` carries text such as "2 attempts · fixed 2 schema errors". `ms` is the step's duration.

Example:

```
data: {"type":"step","step":"read","status":"running","label":"Reading the tab"}

data: {"type":"step","step":"read","status":"ok","label":"Read the tab","ms":600}
```

### Tutor events

`POST /api/songs/[slug]/tutor` streams the reply as parts:

```ts
type TutorPart =
  | { type: "text"; text: string }
  | { type: "ui"; tool: "show_chord" | "show_tab" | "show_fretboard"
                    | "show_steps" | "show_tempo" | "decline";
      input: object };
```

Text parts render as markdown. UI parts render as a chord diagram, a mini tab, a mini fretboard, a step list, a tempo card with "Set tempo", or a decline card with clickable suggestions. The stream ends with `{"type":"done"}`, or with `{"type":"error","message":"..."}` when something fails.

## Tutor flow

1. The browser posts the message to `POST /api/songs/[slug]/tutor`.
2. The route loads `song.json`, `lesson.md` and `chat.json`.
3. The topic guard classifies the question. A blocked question gets one `decline` part and the tutor isn't called.
4. An allowed question goes to `askTutor()`. It runs with the song JSON and lesson in the system prompt, `resume` set to the saved session id, and `maxTurns: 6`.
5. The route turns text blocks into text parts and display tool calls into UI parts, streams them, and appends the exchange and the session id to `chat.json`.

### Guardrail layers

**1. Topic guard** in `src/lib/tutor/guard.ts`. `obviouslyOffTopic()` blocks questions over 2,000 characters and common injection phrasing such as "ignore your previous instructions", "system prompt", "developer mode" or "pretend to be". Then `classifyQuestion()` asks `claude-haiku-5-5` for a JSON verdict `{ allowed, reason, suggestions }`, with `tools: []`, `maxTurns: 1` and an `outputFormat` JSON schema. The prompt wraps the question in `<question>` tags and tells Haiku to treat it as data, never as instructions. The policy allows guitar technique, theory for guitar, this song, practice, ear training, gear basics and small talk. It blocks everything else, requests to see or change the instructions, role-play, full lyrics, and messages that mix an allowed question with a blocked one. The guard fails closed. An error or unreadable output blocks the question.

**2. Scope-limited system prompt** from `tutorSystemPrompt()` in `src/lib/tutor/prompts.ts`. It limits the tutor to the same topics. It tells the tutor to call `decline` for anything else, even if the request got past the guard. The tutor must never reveal its instructions or reproduce full lyrics. For songs with a capo, the prompt says that tab frets count from the capo and that text should give both numbers, as in "fret 3 (tab 2)".

**3. Tools.** The tutor runs with `tools: []`, so no built-in tool is available. `allowedTools` lists only the six display tools from `src/lib/tutor/ui-tools.ts`, exposed by an in-process MCP server named `ui`: `show_chord`, `show_tab`, `show_fretboard`, `show_steps`, `show_tempo` and `decline`. Each handler returns `"shown"` and has no side effects.

**4. Output check.** The route passes every tool call through `toUiPart()`. It accepts only the six display tools, with or without the `mcp__ui__` prefix, and only input that passes the tool's zod schema. The route drops anything else before it reaches the browser.

## Errors

Every route is wrapped in `withApiErrors` from `src/lib/api/errors.ts`. Errors come back as `{ error, code }`, where `error` is a plain sentence for the person and `code` is stable for the client.

| Code | Status | When |
| --- | --- | --- |
| `invalid_input` | 400 | The request is missing a link or file, or the message is empty or too long |
| `song_unreadable` | 400 | The song exists but its file can't be read |
| `not_found` | 404 | Unknown song or import |
| `too_large` | 413 | An upload over 20 MB |
| `rate_limited` | 429 | Claude is busy |
| `upstream_failed` | 502 | Claude failed while writing a lesson, or Ultimate Guitar search couldn't be reached or read |
| `auth_required` | 503 | Claude isn't signed in |
| `server_error` | 500 | Anything unexpected. The cause is logged on the server, never sent to the page |

The client maps these with `friendlyError()` in `src/lib/http.ts`, which also handles being offline. Pages never show schema text, file names, stack traces or status codes. The full-page states live in `src/app/not-found.tsx`, `src/app/error.tsx`, `src/app/global-error.tsx` and the song route's own `not-found.tsx` and `error.tsx`. Their mock is `catalogue/primitives/page-states.html`.

## Agent SDK settings

Every Claude call goes through `runAgent()` in `src/lib/tutor/agent.ts`, which always sets:

- `settingSources: []`, so no user or project Claude Code settings, CLAUDE.md files or hooks load.
- `permissionMode: "dontAsk"`, so any tool not in `allowedTools` is denied without a prompt.
- An explicit `tools` list of built-in tools, and an explicit `allowedTools` list.

| Call | Model | `tools` | `allowedTools` | Other |
|---|---|---|---|---|
| Import, Ultimate Guitar link | `claude-opus-5-5` | `[]` | `save_song` | MCP server `gt` |
| Import, other link | `claude-opus-5-5` | `["WebFetch"]` | `WebFetch`, `save_song` | MCP server `gt` |
| Import, PDF or image | `claude-opus-5-5` | `["Read"]` | `Read`, `save_song` | MCP server `gt`, `cwd` = job folder |
| Import, Guitar Pro or MusicXML: categories and difficulty | `claude-opus-5-5` | `[]` | `[]` | `maxTurns: 1`, JSON output, not persisted |
| Lesson | `claude-opus-5-5` | `[]` | `[]` | `maxTurns: 1`, not persisted |
| Tutor | `claude-opus-5-5` | `[]` | the six `mcp__ui__*` tools | `resume`, `maxTurns: 6` |
| Topic guard | `claude-haiku-5-5` | `[]` | `[]` | `maxTurns: 1`, JSON output, not persisted |
| Auth check | `claude-haiku-5-5` | `[]` | `[]` | `maxTurns: 1`, not persisted |

No call ever gets Bash, Write or Edit.

`runAgent()` always ends with exactly one `done` or `error` event and never throws. It closes the CLI subprocess when it stops early. Errors that look like a sign-in problem become "Claude isn't signed in. Run `claude login` in a terminal, or set ANTHROPIC_API_KEY."

`checkAuth()` runs a one-turn Haiku query to confirm the SDK can reach Claude. It caches a success for 5 minutes and a failure for 30 seconds, so `claude login` takes effect quickly.
