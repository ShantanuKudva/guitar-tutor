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

`usePlayer(song)` walks the song's timeline. In whole-song mode, `buildTimeline()` lists every event of every pass in `arrangement` order. Each event is one slot of a riff that has notes, and can hold several notes (`riffEvents()` groups the riff's notes by slot). A tied note isn't picked again, and a muted note plays as a short, quiet hit.

The scheduler books each note on the Web Audio clock one event ahead of what the screen shows. A `setTimeout` then moves the screen to that event when its time comes. The audio stays on time even when the main thread is busy, and the cursor, fretboard and lyric line follow it.

A slot lasts `60 / bpm / 4` seconds. The gap between two events is the difference in their slots. At the end of a pass the player moves to the next pass. At the end of the song it stops, or starts again from pass 0 if Loop is on.

### Dynamics and velocity

Each note's volume is the pass's dynamic gain multiplied by the note's velocity.

The dynamic comes from the `arrangement` entry, through `DYN_GAIN` in `src/lib/music/dynamics.ts`:

| Marking | `pp` | `p` | `mp` | `mf` | `f` | `ff` |
|---|---|---|---|---|---|---|
| Gain | 0.5 | 0.66 | 0.82 | 1 | 1.2 | 1.35 |

`velocityFor(slot, string)` sets the accent within a 16-slot bar:

- the downbeat, slot 0, gets 1.12
- other beats get 1
- 8th-note offbeats get 0.88
- 16th notes get 0.8
- a note on the D, A or low E string that falls on a beat gets another ×1.08, for the thumb

The current dynamic marking shows on the stage and next to section labels.

### Natural feel

Natural feel is on by default. With it on, each note gets small random changes:

- timing drift of a few milliseconds
- ±9% volume
- ±4 cents of tuning
- a low-to-high roll of 11 to 17 ms per string when several strings sound together, instead of the fixed 8 ms

### Same-string damping and slides

A new note on a string cuts off the note still ringing on that string, as a real string would. A slide note doesn't pick again. It glides the ringing note's pitch to the new fret.

### The click

The metronome clicks on every beat, with an accent on the downbeat. Natural feel never moves or changes the click.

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

The current chord's shape is shaded, the previous note fades, and a slide shows as an arrow.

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

Press **Tap** four times on the beat. Each tap clicks. From the second tap on, the tempo is set from the average gap between taps, clamped to 15 to 140 bpm. The player drops taps older than 2.5 seconds, so pausing starts a new count. The button shows "Tap 1/4", "Tap 2/4" and so on.

### Changing the tempo while playing

A speed preset, the slider, Tap or the tutor's "Set tempo" card all re-time what is already queued. The engine's `cancelFuture()` drops notes and clicks that haven't started yet. Notes that are already ringing keep ringing.

- During the count-in, the clicks you've heard stay. The rest are rescheduled at the new tempo, and the song starts one new beat after the last click.
- Mid-song, the time since the last note is stretched to the new tempo, then scheduling carries on. There is no jump or gap.

### Count-in

With Count-in on, Play first clicks one bar of four beats at the current tempo, accented on beat 1, and shows the count on the stage. The notes start on the next downbeat.

## Lyric sheet

Each line shows its chords over its words. The current line is highlighted, the current chord's words are bold and past lines fade. The sheet scrolls to keep the current line in view. Clicking a line moves the player to that line's pass and slot. See [song-format.md](song-format.md) for how lines link to riff passes.

## Keyboard shortcuts

Shortcuts don't fire while focus is in a text field or select.

| Key | Action |
|---|---|
| Space | Play or pause |
| ← | Step back one note |
| → | Step forward one note and play it |
| T | Tap tempo |
| Esc | Close the tutor sheet |
