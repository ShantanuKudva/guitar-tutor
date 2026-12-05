# Fix rhythm from recording

Tabs imported from Ultimate Guitar text have no real rhythm. The spacing between notes is just how someone typed them. Claude writes each note with a 16th-note slot, but where each note sits inside a bar is still a guess. One bar might start a step late, and another might stagger because the dashes were uneven.

"Fix rhythm from recording" uses the record to correct that. It's free and runs on your computer. It needs an accepted [Auto-sync](autosync.md), because the sync is how the app knows where each bar is in the record. It reuses the audio Auto-sync downloaded.

The app:

1. splits the guitar out of the record with Demucs `htdemucs_6s`, which has a guitar stem (it falls back to everything but the vocals if the six-part split fails),
2. finds where each note starts in the guitar stem with librosa, plus how strong each start is and which pitches it adds, and finds the beat grid in the full mix,
3. fits each bar's notes to those note starts and writes the new slots into the riffs' notes.

You check a report of every bar and accept it or throw it away. Accepting backs up `song.json` and then saves the new one. Frets, chords, riff lengths and lyric lines stay the same, so the song still passes the strict import checks. Only where each note sits inside its bar changes.

## Using it

Open a synced song, go to **Chords & map**, and press **Fix rhythm from recording** on the card at the top. The card only shows once the song has a sync, or a backup to undo.

The steps show live: Separating the guitar, Finding the notes, Fitting the bars. A step that has been quiet for 20 seconds shows "Still working…". It shares Auto-sync's one-at-a-time queue, so it waits while another song is being analysed.

The report starts with a summary such as "Moved notes in 18 of 40 bars, across 5 riffs. 14 bars were left as written. Check them by ear." Below it, each riff shows a small card per bar: the chord, two rows of 16 dots (where the notes are now, and where the record plays them), and how many of the bar's notes were heard. Bars that change are highlighted. Bars left alone are amber, with the reason:

- too few of the notes were heard (under 60% across all the times the riff is played),
- the bar wasn't found in the record.

Results made before song format version 2 can also show a third reason: the record's timing would have put two notes on one string in neighbouring 16ths, which v1 tab text couldn't hold. Notes are data now, so a new fit always writes what the record suggests, including a bar's first note moving onto the downbeat right before another note on the same string.

**Accept** saves the song and reloads the page. **Discard** forgets the result. **Undo last fix** puts the newest backup back. Each undo removes the backup it restored, so pressing it again goes one more version back.

## How the fit works

The fit lives in `src/lib/rhythm/fit.ts` and has no I/O, so it is unit-tested with synthetic note starts.

1. **Record clock.** The accepted sync's line starts (and `end`) give a straight line from song position to record time between each pair of timed lines, extended at the record's typical rate before the first and after the last. This is the record's own clock, without the player's tempo clamping.
2. **Bars on the record.** Each riff is cut into 16-slot bars. For every pass of the riff, a bar's downbeat comes from the record clock and is snapped to the nearest beat when one is within 35% of a beat. The bar's length comes from the beat grid, folded to the quarter note the sync implies (the beat tracker often counts eighths). A lyric line that is stretched in the sync therefore doesn't stretch its bars. Each later beat is nudged onto a tracked beat when one is very close.
3. **Detector lag.** Note starts tend to sit a fixed fraction of a slot off the beat grid, because of detector and beat-tracker latency. The fit measures that lag over the whole song (a strength-weighted circular mean of each start's offset from its nearest slot) and removes it. Only a fraction of a slot is removed, so a real one-step shift survives.
4. **Alignment.** The bar's note events (simultaneous notes count as one event, from `parseRiff`) are lined up with the note starts heard in the bar by a monotonic dynamic programme. Matching costs the distance in slots, plus up to 1.5 slots when the start's new pitches don't include the event's (from tuning, capo and fret). Skipping a tab note costs 2 slots. Skipping a note start costs 0.8 slots, less for weak ones. A note is never matched more than 3 slots from where the tab has it. The counts can differ.
5. **Slots.** A matched start becomes the nearest 16th. The bar's first note goes on the downbeat when its start is within one slot of it. Two notes never share a slot.
6. **Across passes.** Riffs repeat, so each event takes the median slot over all the passes (with two passes, the one nearer the tab). One sloppy pass gets outvoted. Unmatched events are placed between their neighbours in proportion to where the tab has them, and the order is kept.
7. **Confidence.** A bar's confidence is the share of its events matched over all passes. Only bars at 60% or more change. The others are left as written and flagged.

`src/lib/rhythm/rewrite.ts` then moves each event's notes to its new slot (`placeNotes()`). Frets, strings, slides, chords and the riff's length are untouched. Every changed bar is written as fitted. The only check is that the slots still increase and stay inside the riff, and the fit already guarantees both.

### Limits

- The fit can only choose between the note starts it hears. When the guitar plays steady 16ths, which is common in fingerpicking, every slot has a start. The tab's own positions and the pitch match then decide, and many bars stay as they are.
- If the song's arrangement doesn't match the record (missing or extra bars), bars land in the wrong place, few notes match, and those bars are flagged rather than changed.
- Only 4/4 bars of 16 slots are fitted. A short last bar is fitted over its own length.

## Files

```
tools/audio/onsets.py            separate: Demucs guitar stem; detect: librosa note starts, chroma, beats
src/lib/rhythm/fit.ts            the fit (pure)
src/lib/rhythm/rewrite.ts        moves the riffs' notes to the fitted slots, builds the report (pure)
src/lib/rhythm/onsets.ts         runs onsets.py, parses its output
src/lib/rhythm/run.ts            the pipeline, the result waiting for review, finding the record
src/lib/rhythm/jobs.ts           in-memory job registry
src/lib/rhythm/versions.ts       song.json backups and undo
src/components/rhythm/RhythmFixPanel.tsx
```

On disk, under the git-ignored `data/` folder:

```
data/songs/<slug>/audio/<videoId>/guitar.wav       the guitar stem, mono 22.05 kHz (about 10 MB for 4 minutes)
data/songs/<slug>/audio/<videoId>/onsets.json      note starts, chroma and beats, reused on the next run
data/songs/<slug>/audio/rhythm.json                a result waiting for review (survives a restart)
data/songs/<slug>/versions/<time>.json             song.json backups, e.g. 2026-12-05T22-40-00-000Z.json
```

The record is the accepted Auto-sync's video, or the newest download if that one is gone. If no download is left, the button says to run Auto-sync again.

## API

| Route | Does |
| --- | --- |
| `POST /api/songs/[slug]/rhythm` | Starts a fix → `{id}`. Without an accepted sync: 400 `{error: "Run Auto-sync first, so the app knows where each bar is in the record.", code: "needs_sync"}` |
| `GET /api/songs/[slug]/rhythm` | `{synced, running, pending, versions}` |
| `GET /api/songs/[slug]/rhythm/[id]/events` | Server-sent events: `step` (separate, onsets, fit), then `report` and `done`, or `error` `{message, retryable}` |
| `POST /api/songs/[slug]/rhythm/[id]/accept` | Backs up `song.json` to `versions/`, saves the fitted song → `{saved, backup}`. 409 if the song changed since the fit |
| `DELETE /api/songs/[slug]/rhythm/[id]` | Stops or discards a fix. The guitar stem stays cached |
| `GET /api/songs/[slug]/versions` | Backups, newest first → `{versions: [{name, createdAt}]}` |
| `POST /api/songs/[slug]/versions` | Undo: restores the newest backup and removes it → `{restored}` |

## Timing on an M4 (16 GB)

Measured on a 3:56 song, with the six-part model already downloaded: guitar separation 29 s (55 s on a cold first run), note starts 3 s, fitting about 20 ms. A second run on the same video reuses the stem and the note starts and takes well under a second. The six-part model is about 55 MB, downloaded once into the Hugging Face cache. The step shows the download progress the first time.
