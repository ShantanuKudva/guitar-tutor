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

A tab doesn't say how long each part of the real recording lasts, so at the song's bpm the lyric lines drift away from the record. A sync fixes this with the time each line starts in the record, stored in `sync.json` (see [song-format.md](song-format.md)). Its mock is `catalogue/pages/sync.html`. The maths is in `src/lib/music/sync.ts` and the bar in `src/components/player/SyncBar.tsx`.

### Making a sync

The only way to make a sync is Auto-sync. **Auto-sync from YouTube** in the transport opens the Auto-sync panel (`src/components/sync/AutoSyncPanel.tsx`) under the stage. After you accept its result, the player switches to the new sync straight away. If you ticked "Use the record's tempo", the page reloads so it picks up the new bpm. Once a song has a sync, the button reads **Re-sync from YouTube**.

### Playing with a sync

Once a song has a sync, a **Synced to recording** bar shows under the transport with the number of lines, the length and the lead-in. **Follow recording timing** is on by default. Turn it off to go back to the song's bpm. Switching it stops playback, because the two timings don't line up mid-song. **Clear sync** deletes `sync.json`.

With a sync and Follow recording timing on, whole-song playback follows the record the way a guitarist would. It keeps a steady tempo inside each line and lines up again at every line start. It never squeezes or stretches a line to fill the time between two taps.

- Each timed line start is an anchor. The stretch from one anchor to the next is a segment. Its raw factor is the record's time for it divided by its time at the song's bpm. A stretch with no timed line, such as a pass with no lyric line, belongs to the segment before it.
- The record's overall factor is the median of the raw factors between taps, so one bad tap doesn't move it.
- A segment plays at its raw factor clamped to the overall factor ±15%. Every segment starts exactly on its anchor.
- If the record is shorter than the segment at that tempo, the player cuts the notes and clicks that would fall at or after the next anchor. The next line starts on time.
- If the record is longer, the segment ends early and the player holds, with no notes and no clicks, until the next anchor.
- Cuts and holds are a fallback for a sheet whose bars don't match the record. [Fit structure to recording](structure.md) removes or repeats whole bars so each line lasts as many bars as on the record, after which synced playback needs almost no cuts or holds.
- Before the first timed line the song plays at the overall factor, and the time left over is the lead-in. After the last anchor it plays at the overall factor too.
- `end` closes the last line when that line has a tap. The player ignores an `end` that would cut the last line short.
- If the song has lyrics, taps on instrumental lines are skipped (except as the first anchor). Their start is a guess, so the music places them.
- `scheduleNextAlt()` places every event at `origin + recordTime × songBpm / bpm`. `origin` is the audio time of record time 0. Play, a seek and a tempo change set it. Nothing is scheduled before the note already played, or less than 20 ms from now.
- The speed presets and the slider still work, so 0.5× plays the record's timing at half speed. A tempo change keeps the current record position. After the 120 ms debounce the player re-derives `origin` from it. A tempo change during the lead-in stretches what's left of it.
- The click falls every 4 slots at the segment's tempo. Cut beats and holds have no click.
- From the top (pass 0, first note), Play waits for the first line's start before the first note, instead of a count-in. Press Play when you start the record and the two line up.
- Starting anywhere else uses the normal count-in.
- Riff practice on its own ignores the sync.

### Vocals

When Auto-sync extracted the record's vocals (`GET /api/songs/[slug]/audio` answers `{ vocals: true }`), the synced bar also shows a **Vocals** switch and a volume slider. The switch is on by default and turns on again when you accept a new auto-sync. Vocals only play while Follow recording timing is on, because they need the recording's timeline. The Sound switch (Both, Notes, Click only, Mute) controls the app's guitar and click only. It never mutes the vocals.

`useVocals()` in `src/components/player/useVocals.ts` plays them with an `HTMLAudioElement` that streams `/api/songs/[slug]/audio/vocals`, not with the Web Audio scheduler:

- `preservesPitch` is on and `playbackRate` is `bpm / songBpm`, so 0.25× to 1× slows the singing without changing its pitch.
- The player's `syncClock()` gives the recording time from the same `origin` the guitar uses: `(audio now − origin) / (songBpm / bpm)`. Vocals and guitar share one clock, so holds and cuts don't make them drift apart.
- Play sets `currentTime` to that time and starts the audio. Pause pauses it. Next, previous, a line click or a tab click while stopped moves `currentTime` to the new spot.
- During the count-in the vocals wait on the spot the song starts from, and start with the first note. From the top, they start at once from 0 with the lead-in.
- Every 250 ms while playing, a drift check compares `currentTime` with the expected time. Under 0.08 s it does nothing. Up to 0.3 s it nudges `playbackRate` 3% faster or slower for a second. Over 0.3 s it jumps.
- After a tempo change, `playbackRate` follows and the vocals jump back in place once the player has re-timed its queue (150 ms, after its 120 ms debounce).

Without a sync, or with the switch off, the player uses the plain slot maths described under Playback. The synced timing runs in its own scheduler, `scheduleNextAlt()`, so that path doesn't change. A regression test checks the no-sync note and click times for the first 2 bars of the seed song.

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
