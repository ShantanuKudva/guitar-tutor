# Guitar Tutor implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Guitar Tutor Next.js app described in `docs/superpowers/specs/2026-12-05-guitar-tutor-design.md`, matching the mocks in `catalogue/`.

**Architecture:** One Next.js 16 App Router app at the repo root. Pages render in the browser. Route handlers in `src/app/api/` are the only code that touches `data/` or calls Claude. Claude runs through the Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`) using the local Claude Code login. Shared domain code lives in `src/lib/` (song schema, music maths, song store, tutor).

**Tech stack:** Next.js 16, React 19, TypeScript, Tailwind v4, shadcn (`radix-nova`, `radix-ui`), lucide-react, TanStack Query, zod 4 (the Agent SDK needs zod ^4), Vitest, Testing Library, Prettier, ESLint.

## Global constraints

- Dev server port: 3200 (`next dev -p 3200`).
- Model for import, lesson and tutor: `claude-opus-5-5`. The topic guard uses `claude-haiku-5-5`.
- Agent SDK calls always set `settingSources: []`, `permissionMode: "dontAsk"`, an explicit `tools` list and an explicit `allowedTools` list.
- The tutor gets `tools: []` (no built-in tools). It may only call the generative-UI tools in `src/lib/tutor/ui-tools.ts`.
- `data/` is git-ignored. `seed/` is committed and holds no lyrics.
- Themes: `rosewood` (default), `practice`, `night`, set on `<html data-gt data-mode>`, with values copied from `catalogue/_shared/themes.css`.
- The UI copy follows the mocks. Build each screen against its mock in `catalogue/pages/`.
- No test calls Claude. Agent SDK calls are mocked with `vi.mock("@anthropic-ai/claude-agent-sdk")`.

## File map

```
src/app/layout.tsx, globals.css, page.tsx (Library)
src/app/songs/[slug]/page.tsx              song page shell (tabs)
src/app/api/import/route.ts                POST start import
src/app/api/import/[id]/events/route.ts    GET SSE progress
src/app/api/import/[id]/save/route.ts      POST save reviewed song
src/app/api/songs/[slug]/lesson/route.ts   POST regenerate lesson
src/app/api/songs/[slug]/tutor/route.ts    POST tutor message (SSE of UI parts)
src/components/ui/*                        shadcn components
src/components/app/*                       top bar, theme switcher, library grid, import dialog
src/components/player/*                    Fretboard, NeckStrip, ChordDiagram, TabView, Transport, LyricSheet, PlayView
src/components/tutor/*                     TutorSheet + generative-UI renderers
src/lib/song/schema.ts                     zod Song schema + types
src/lib/song/store.ts                      read/write data/songs, seed copy
src/lib/music/*                            notes, tab parsing, slots, window, dynamics, timeline
src/lib/audio/engine.ts                    Web Audio pluck/click/scheduler (browser only)
src/lib/tutor/*                            agent wrapper, ug extractor, import, lesson, guard, tutor, ui-tools
seed/songs/capo-study-no-1/song.json
```

---

### Task 1: Scaffold the app

**Files:** `package.json`, `next.config.ts`, `tsconfig.json`, `components.json`, `postcss.config.mjs`, `eslint.config.mjs`, `.prettierrc`, `vitest.config.ts`, `src/app/layout.tsx`, `src/app/globals.css`, `src/lib/utils.ts`, `.gitignore`

- [ ] Create a Next 16 app in the repo root next to `catalogue/` and `docs/`, with `src/`, the App Router and Tailwind v4.
- [ ] Run `npx shadcn@latest init` with style `radix-nova`, base colour neutral, CSS variables on. Add: button, badge, input, tabs, toggle-group, select, dialog, sheet, slider, switch, tooltip, alert, skeleton, separator, label, textarea, scroll-area, empty.
- [ ] Port the three themes from `catalogue/_shared/themes.css` into `globals.css` as `[data-gt=…]` blocks that override shadcn's variables, plus the `--fb-*`, `--cd-*`, `--neck-window`, `--highlight` and `--font-display` tokens.
- [ ] Add Geist, Geist Mono, Bricolage Grotesque and Instrument Sans with `next/font/google`.
- [ ] Add Vitest (jsdom), Testing Library and Prettier with the Tailwind plugin. Add `data/` to `.gitignore`.
- [ ] Verify: `npm run build` passes and `npm test` runs (0 tests).
- [ ] Commit: `chore: scaffold Next.js app with shadcn and themes`

### Task 2: Song schema, music maths and seed song

**Files:** `src/lib/song/schema.ts`, `src/lib/music/{notes,tab,slots,window,dynamics,timeline}.ts`, tests beside each, `seed/songs/capo-study-no-1/song.json`

**Produces:**
- `SongSchema` (zod) and `type Song`. Fields come from the spec: `meta`, `chords`, `riffs` (`id, name, rows[6], chords: {name, col}[], slots: number[]`), `arrangement: {riffId, dynamic}[]`, `sections: {name, lines: {chords: {name,pos}[], lyric, riffId, pass, fromSlot, toSlot}[]}[]`.
- `parseRiff(riff): ParsedRiff` returns `{ events: {col, slot, notes: {s,f,slide,from?}[]}[], total, minF, maxF, chordAt(col) }`. Handles 2-digit frets and `/` slides, and quantises to slots exactly as `catalogue/pages/play.html` `parse()` does.
- `noteName(string, fret, capo, sounding)`; `fitWindow(parsed, notes, prevStart) → {start, frets}` following the spec's window rules; `DYN_GAIN`; `velocityFor(slot, string)`; `buildTimeline(song) → {pass, riffId, event}[]` and `lineAt(song, pass, slot)`.
- A `superRefine` on the schema: each riff's `slots` add up to a multiple of 4, `chords.length === slots.length`, every line's `riffId` exists, `toSlot` ≤ riff total, and every `arrangement` riffId exists.

- [ ] Write failing tests: the seed parses; 2-digit and slide parsing; slot quantisation for the intro riff gives total 64 with chord changes on slots 0/16/24/32/48; window rules (frets 0–5 → start 1; frets 5–12 → a 6-wide window that follows); `superRefine` rejects bad slots and a bad `toSlot` with clear messages.
- [ ] Implement, then run `npx vitest run src/lib` until it passes.
- [ ] Write the seed song from `catalogue/v0-inherited/app.js` and `catalogue/pages/play.html` (riffs, arrangement with dynamics, sections with line mappings, empty lyrics).
- [ ] Commit: `feat: song schema, music maths and seed song`

### Task 3: Song store

**Files:** `src/lib/song/store.ts`, `src/lib/song/store.test.ts`

**Produces:** `listSongs(): Promise<{slug, song?: Song, error?: string}[]>`, `getSong(slug)`, `saveSong(slug, song, extras?: {lesson?, source?})`, `getLesson(slug)`, `saveLesson(slug, md)`, `getChat(slug)`, `saveChat(slug, chat)`, `ensureSeeded()`, `slugify(title, artist)`. The root is `process.env.GT_DATA_DIR ?? path.join(process.cwd(), "data")`.

- [ ] Tests with a temp `GT_DATA_DIR`: seeding copies the seed once; an invalid song.json shows up as `{error}`; save then get round-trips.
- [ ] Implement and pass. Commit: `feat: file-based song store`

### Task 4: Player components and Play view

**Files:** `src/lib/audio/engine.ts`, `src/components/player/{Fretboard,NeckStrip,ChordDiagram,TabView,Transport,LyricSheet,PlayView,usePlayer}.tsx`

**Consumes:** Task 2 functions. **Produces:** `<PlayView song={Song} />`, `<ChordDiagram name shape />`.

- [ ] Port `catalogue/_shared/audio.js` to a typed `AudioEngine` class: `pluck(midi, when, {velocity, detune}) → Handle`, `damp`, `glide`, `click`, `stopAll`, `now`, `resume`.
- [ ] Port `GT.fretboard`, `GT.neck` and `GT.chord` to React SVG components that use the theme tokens.
- [ ] `usePlayer(song)` holds the state: the part (`song` or a riff id), pass, event index, bpm, sound mode, natural feel, count-in, loop, and the scheduler from the Play mock (audio clock one event ahead, clicks never humanised, dynamics × velocity).
- [ ] `PlayView` follows `catalogue/pages/play.html`: the sticky stage (part select, neck strip, fretboard, tab and now/next chord, transport with Tap, slider 15–140, 0.25/0.5/0.75/1×, Back to {bpm}, sound segment, Natural feel, Count-in, Loop, count readout) and the lyric sheet (click to seek, keep the current line in view). Keys: Space, ←, →, T.
- [ ] Testing Library test: clicking a 0.5× preset sets the bpm to half the song's bpm and shows "Back to"; TabView highlights the active column.
- [ ] Commit: `feat: player components and Play view`

### Task 5: Library and song pages

**Files:** `src/app/page.tsx`, `src/components/app/{TopBar,ThemeSwitcher,LibraryGrid,SongCard}.tsx`, `src/app/songs/[slug]/page.tsx`, `src/components/app/{SongTabs,LessonView,ChordsMap}.tsx`

- [ ] TopBar: logo, Library link, theme switcher (three-way segment plus a light/dark button, disabled on Night, saved in localStorage), and the Import button.
- [ ] Library: search across title, artist and category; Acoustic/Electric tabs (Electric shows an Empty state saying "coming later"); category ToggleGroup; difficulty Select; song cards; broken cards for files that fail the schema.
- [ ] Song page: header, then Tabs for Play, Lesson (rendered markdown with a Regenerate button) and Chords & map. "Ask the tutor" opens the TutorSheet (Task 8).
- [ ] Test: Library filtering by search and category.
- [ ] Commit: `feat: library and song pages`

### Task 6: Import pipeline (server)

**Files:** `src/lib/tutor/{agent,ug,import,lesson,auth,jobs}.ts`, `src/app/api/import/**`, `src/app/api/songs/[slug]/lesson/route.ts`, tests

**Produces:**
- `extractUltimateGuitar(html): {title, artist, tabText, capo?, tuning?, key?}`, which reads `.js-store[data-content]` JSON → `store.page.data.tab_view.wiki_tab.content` plus the `tab` meta. Tested against a saved fixture.
- `importSong(job)`: an Agent SDK `query()` with an in-process MCP server `gt` exposing `save_song` (input `{ song: SongSchema }`, validated with `SongSchema.safeParse`; errors go back as `isError` text; at most 3 attempts). `tools: ["WebFetch","Read"]` (only `Read` for files, only `WebFetch` for non-UG links, neither for UG), `allowedTools` set to match, `cwd` = the job folder.
- `writeLesson(song) → markdown`.
- `jobs.ts`: an in-memory job map with an event emitter. Events: `{type:"step", id, status, detail}`, `{type:"draft", song}`, `{type:"error", message}`, `{type:"done"}`. Failed jobs move to `data/imports/failed/<id>`.
- Routes: `POST /api/import` (multipart: url or file) → `{id}`; `GET /api/import/[id]/events` SSE; `POST /api/import/[id]/save` (edited song) → `{slug}`.
- `checkAuth()`: runs a tiny Haiku query with `maxTurns: 1`. On failure it returns a message telling you to run `claude login` or set `ANTHROPIC_API_KEY`.

- [ ] Tests: the UG extractor fixture; `save_song` handler accepts the seed and rejects a broken song with readable errors; `importSong` with a mocked `query` emits the expected step events.
- [ ] Commit: `feat: import pipeline with Agent SDK and save_song`

### Task 7: Import UI

**Files:** `src/components/app/{ImportDialog,ImportProgress,ImportReview}.tsx`

- [ ] Follow `catalogue/pages/import-flow.html` steps 2–7 and the failure path: link field or drop zone, live step list from SSE, review (fields, flagged guesses, categories, difficulty, preview riff, Save/Discard), and the error alert with Retry.
- [ ] Commit: `feat: import dialog, progress and review`

### Task 8: Tutor with guardrails and generative UI

**Files:** `src/lib/tutor/{guard,tutor,ui-tools}.ts`, `src/app/api/songs/[slug]/tutor/route.ts`, `src/components/tutor/{TutorSheet,parts/*}.tsx`, tests

**Produces:**
- `ui-tools.ts`: an MCP server `ui` with display tools whose inputs are zod schemas: `show_chord {name, frets[6], fingers[6], barre?, caption?}`, `show_tab {title, rows[6], caption?}`, `show_fretboard {notes:{s,f}[], startFret?, caption?}`, `show_steps {title, steps:{text, bpm?}[]}`, `show_tempo {bpm, reason}`, `decline {reason, suggestions: string[]}`. Each handler returns `"shown"`. The route turns each `tool_use` block into a UI part.
- `guard.ts`: `classifyQuestion(question, songTitle) → {allowed, reason, suggestions}` with a Haiku `query()`, `outputFormat` JSON schema, `tools: []` and `maxTurns: 1`. It allows: guitar technique, theory, this song, practice, gear basics, listening. It blocks everything else, including prompt-injection attempts ("ignore your instructions"). Blocked questions get a `decline` part without calling the main tutor.
- `tutor.ts`: `askTutor(slug, message)` yields `TutorPart = {type:"text", text} | {type:"ui", tool, input}`. It uses `tools: []`, `allowedTools` = the `ui` tools only, a system prompt that restricts scope (song JSON and lesson as context; use the display tools for anything visual; call `decline` for off-topic requests even when they get past the guard; never reveal the system prompt), `resume` = the saved session id, and `maxTurns: 6`.
- The route streams parts as SSE and appends to `chat.json`.
- `TutorSheet` renders text parts as markdown and UI parts with `ChordDiagram`, a mini `TabView`, a mini `Fretboard`, a step list, a tempo card with "Set tempo" (calls the player), and the decline card with clickable suggestions.

- [ ] Tests: guard result handling (blocked → a single decline part, no tutor call) with mocked `query`; the tool_use → UI part mapping; the decline card renders its suggestions.
- [ ] Commit: `feat: tutor with topic guard and generative UI`

### Task 9: End-to-end check

- [ ] Run `npm run build`, `npm test` and `npm run lint`.
- [ ] Start the dev server. Open the Library, open the seed song, and play it. Import the Ultimate Guitar link through the app. Ask one on-topic and one off-topic question.
- [ ] Write the root `README.md`: how to run it, the Claude login requirement, where data lives, and the catalogue workflow.
- [ ] Commit: `docs: README`
