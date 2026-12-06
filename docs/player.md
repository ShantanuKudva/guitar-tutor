# Player

The Play tab on a song page is where you practise. Its locked mock is `catalogue/pages/play.html`. The code lives in `src/components/player/`, `src/lib/music/` and `src/lib/audio/engine.ts`.

The sticky stage at the top holds, from top to bottom:

- a part picker: "Whole song (follows lyrics)", or one riff on its own, which loops
- the full-neck strip
- the fretboard
- the tab strip with its cursor, the current chord's diagram and the next chord's name
- the transport

The lyric sheet scrolls below the stage.

## Playback

### Audio clock scheduling

`usePlayer(song)` walks the song's timeline. In whole-song mode, `buildTimeline()` lists every event of every pass in `arrangement` order. Each event is one tick of a riff that has notes, and can hold several notes (`riffEvents()` groups the riff's notes by tick). A tied note isn't picked again, and a muted note plays as a short, quiet hit.

The scheduler books each note on the Web Audio clock one event ahead of what the screen shows. A `setTimeout` then moves the screen to that event when its time comes. The audio stays on time even when the main thread is busy, and the cursor, fretboard and lyric line follow it.

Time inside a riff is counted in ticks, 24 to a quarter note (see [song-format.md](song-format.md#time-ticks-bars-and-tempo)). A tick lasts `60 / bpm / 24` seconds, where bpm always counts quarter notes. The gap between two events is the difference in their ticks, so triplets (8 ticks apart), 16th-note triplets (4) and 32nds (3) play exactly where they are written. At the end of a pass the player moves to the next pass. At the end of the song it stops, or starts again from pass 0 if Loop is on.

### Meters

Each riff plays in its meter: its own `timeSignature`, or the song's, or 4/4. `parseRiff()` in `src/lib/music/tab.ts` attaches the meter and the bar length to each riff, and `src/lib/music/meter.ts` does the arithmetic. A riff can change meter from the one before it, so a song can move from 4/4 to a bar of 2/4 or a 7/8 bridge.

The pulse is what the metronome clicks and what Tap expects:

| Meter | Pulse | Clicks per bar |
|---|---|---|
| 4/4, 3/4, 2/4, 5/4 | quarter note | 4, 3, 2, 5 |
| 2/2 | half note | 2 |
| 6/8, 9/8, 12/8 | dotted quarter | 2, 3, 4 |
| 3/8, 5/8, 7/8 | eighth note | 3, 5, 7 |

In 6/8, 9/8 and 12/8 the tempo readout adds the dotted-quarter pulse next to the quarter-note bpm, as in "90 bpm · ♩. = 60".

### Count readout

The count at the right of the transport shows where the current note falls. It counts the meter's written beat, so 4/4 counts quarters and 6/8 and 7/8 count eighths:

| Where | Reads |
|---|---|
| 16ths in 4/4 | 1, 1 e, 1 &, 1 a, 2 … |
| 8th-note triplets | 1, 1 trip, 1 let, 2 … |
| 6/8 | 1, 2, 3, 4, 5, 6 |
| 7/8 | 1 to 7 |

Under the count, "bar N" counts bars of the current riff in its own meter, followed by the meter when it isn't 4/4 ("bar 3 · 7/8"). The stage's position label uses the same bar number.

### Dynamics and velocity

Each note's volume is the pass's dynamic gain multiplied by the note's velocity.

The dynamic comes from the `arrangement` entry, through `DYN_GAIN` in `src/lib/music/dynamics.ts`:

| Marking | `pp` | `p` | `mp` | `mf` | `f` | `ff` |
|---|---|---|---|---|---|---|
| Gain | 0.5 | 0.66 | 0.82 | 1 | 1.2 | 1.35 |

`velocityFor(tick, string, meter)` sets the accent within a bar:

- the downbeat gets 1.12
- other pulses get 1 (the beats in 4/4, the dotted quarters in 6/8)
- 8th-note offbeats and triplet notes get 0.88
- 16th notes and anything finer get 0.8
- a note on the D, A or low E string that falls on a pulse gets another ×1.08, for the thumb

The current dynamic marking shows on the stage and next to section labels.

### Natural feel

Natural feel is on by default. With it on, each note gets small random changes:

- timing drift of a few milliseconds
- ±9% volume
- ±4 cents of tuning
- a low-to-high roll of 11 to 17 ms per string when several strings sound together, instead of the fixed 8 ms

### Strums

A chord of three or more strings is strummed. A down stroke rolls low to high across all its strings. An up stroke rolls high to low over the top four strings and is softer. The direction comes from where the chord falls (`strumDirection()` in `src/lib/music/meter.ts`):

- On the beat: down. On the "&" and on 16th offbeats ("e", "a"): up.
- A swung pair (the beat and its "let"): down, up.
- A full 8th-note triplet (the beat, "trip" and "let"): down, up, down. `parseRiff()` looks at the whole beat to tell a full triplet from a swung pair.
- 6/8, 9/8 and 12/8: the three eighths of each dotted beat go down, up, down, and 16ths between them are ups.
- 7/8 and other eighth-note meters alternate down and up on the eighths from the bar line.

Beat 1 is accented, and in 4/4 and 2/4 the backbeats get a lighter accent.

### Same-string damping, slides and bends

A new note on a string cuts off the note still ringing on that string, as a real string would. A slide note doesn't pick again. It glides the ringing note's pitch to the new fret.

A bend uses the same pitch glide on the note it picks. `planEvent()` in `src/lib/audio/engine.ts` works out the timing and the engine plays it:

- The note is picked at its fret, and 30 ms later its pitch glides up by the bend's semitones (½ step to a whole step) over a quarter of the note, between 40 and 120 ms.
- A released bend glides back down to the fretted pitch at 60% of the note, and never sooner than 150 ms after the pick.
- The note's length is its `duration` when the song has one, otherwise the gap to the next note.

The tab shows a bend as `7b(9)` (fret 7 bent a whole step, sounding like fret 9), `7b(9)r` when it is released, and `7b` or `7br` for a quarter-tone or 1½-step bend. On the fretboard the bent note's name carries a small label: `↑½`, `↑full`, and `↓` after it when the bend is released. The fret readout above the board spells it out, as in "B string · fret 8, bend full and release".

### The click

The metronome clicks on every pulse of the riff's meter (see [Meters](#meters)), with an accent on the first pulse of each bar. Natural feel never moves or changes the click.

### Sound

Notes play through sampled steel-string acoustic guitar, loaded with `soundfont-player`. The samples download over the network the first time you press Play. If they fail to load, the engine falls back to a Karplus–Strong string synth with body filters and room reverb, ported from the v0 practice page. One `AudioContext` serves the whole app.

The sound switch has four modes:

- **Both** plays notes and the click.
- **Notes** plays notes only.
- **Click only** keeps the metronome and the moving fretboard so you play the notes yourself.
- **Mute** plays nothing but keeps the display moving.

## Sync to recording

Sync to recording is in development on the feature/auto-sync branch (see issue #1).

## Fretboard

The fretboard uses `react-guitar` to draw the strings, frets and notes. It is drawn at a fixed size, so it never shrinks to fit.

### Real fret numbers

Fret numbers on the board are real frets. Tab frets count from the capo, so the app adds the capo before drawing. The stage shows both, as in "fret 3 (tab 2)". `toPhysical()` in `src/lib/music/window.ts` converts a window of tab frets to real frets.

### Capo overlay

The capo works as the nut. When the board starts at the capo, react-guitar's first column becomes the capo: a padded clamp across all six strings, labelled "capo 1" instead of a fret number. The next column is real fret 2. Open strings light up on the capo with the note they sound, so the open A string shows B♭ with capo 1. When the window moves past the capo, the clamp is hidden.

Chord diagrams follow the same rule. The top bar is drawn as a capo, and the shape hangs under it exactly as the standard shape, so an F shape still looks like an F. The row labels are real frets: with capo 1 they read 2, 3, 4, 5. The caption says "F shape · capo 1".

The current chord's shape is shaded, the previous note fades, a slide shows as an arrow and a bend shows its label.

## Tab strip

The tab under the fretboard is drawn by `renderTab()` in the riff's meter, with `|` between bars. Each beat gets the finest subdivision used inside it: a straight beat has four 16th-note columns, a beat of 8th-note triplets three, a beat of 16th-note triplets six and a beat of 32nds eight. A beat that mixes 16ths and triplets falls back to a column every 2 ticks. The cursor covers the current note's column, and clicking a column moves the player to that tick.

### Window rules

`fitWindow()` in `src/lib/music/window.ts` decides which frets the board shows, based on the riff's lowest and highest fretted notes:

- If the riff stays within frets 0 to 6, the board shows the nut and frets 1 to 5, or up to the riff's highest fret.
- If the riff spans 7 frets or fewer higher up the neck, the board shows just that span, with one fret of room below.
- Otherwise the board shows a 6-fret window. It stays put while the current notes fit and jumps to one fret below the lowest note when they don't.

A window at the nut grows by the capo when converted to real frets. A window higher up shifts up by the capo.

### Neck strip

Above the fretboard, the neck strip shows all 15 frets. The riff's notes appear as faint dots and the current note is bright. A box marks which frets the big fretboard is showing. Clicking the strip moves the box, and the fretboard follows.

## Tempo

The tempo slider runs from 15 to 140 bpm.

### Speed presets

The **0.25×**, **0.5×**, **0.75×** and **1×** buttons set the tempo to that fraction of the song's `meta.bpm`, rounded to a whole number. A preset shows as pressed when the current tempo matches it. When the tempo differs from the song's, a **Back to {bpm}** button appears and resets it.

### Tap tempo

Press **Tap** four times on the beat. In 6/8, 9/8 and 12/8 tap the dotted quarter, the beat you feel, and the player converts it to quarter notes. Each tap clicks. From the second tap on, the tempo is set from the average gap between taps, clamped to 15 to 140 bpm. The player drops taps older than 2.5 seconds, so pausing starts a new count. The button shows "Tap 1/4", "Tap 2/4" and so on.

### Changing the tempo while playing

A speed preset, the slider, Tap or the tutor's "Set tempo" card all re-time what is already queued. The engine's `cancelFuture()` drops notes and clicks that haven't started yet. Notes that are already ringing keep ringing.

- During the count-in, the clicks you've heard stay. The rest are rescheduled at the new tempo, and the song starts one new pulse after the last click.
- Mid-song, the time since the last note is stretched to the new tempo, then scheduling carries on. There is no jump or gap.

### Count-in

With Count-in on, Play first clicks one bar of pulses in the starting riff's meter at the current tempo, accented on each bar's first pulse, and shows the count on the stage. That is four clicks in 4/4, three in 3/4, four in 12/8 and seven in 7/8. When a bar has fewer than three pulses, as in 6/8 or 2/4, it counts two bars. The notes start on the next downbeat.

## Lyric sheet

Each line shows its chords over its words. The current line is highlighted, the current chord's words are bold and past lines fade. The sheet scrolls to keep the current line in view. Clicking a line moves the player to that line's pass and first tick. See [song-format.md](song-format.md) for how lines link to riff passes.

## Keyboard shortcuts

Shortcuts don't fire while focus is in a text field or select.

| Key | Action |
|---|---|
| Space | Play or pause |
| ← | Step back one note |
| → | Step forward one note and play it |
| T | Tap tempo |
| Esc | Close the tutor sheet |
