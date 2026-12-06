# Fit structure to recording

A tab from a website often has the right chords but the wrong number of bars. A line that the record plays over four bars gets three on the sheet, or an intro is twice as long as the record's. Synced playback copes by cutting the end of a line or holding in silence until the next one, and that sounds broken.

"Fit structure to recording" counts the bars the record plays between each pair of synced line starts and proposes a song with whole bars removed or repeated, so the sheet has the record's bar structure. You review it, then accept or discard it. Accepting backs up `song.json` and `sync.json` to `versions/`, so **Undo last fix** puts both back.

It needs an accepted [Auto-sync](autosync.md). It downloads and analyses nothing: it reads the sync and whatever Auto-sync and the [rhythm fix](rhythm.md) already saved for the accepted recording.

## Using it

Open a synced song, go to **Chords & map**, and press **Fit structure to recording** on the "Bars from the record" card. It sits above the rhythm card and only shows once the song has a sync, or a backup to undo.

The steps show live: Reading the sync, Measuring bars on the record, Planning the edits. They take well under a second.

The report starts with a summary, for example "Matched 22 of 25 lines to the record: added 2 bars, removed 6 bars. 3 lines were left as written: check them by ear." Under it are the synced-playback totals now and with the proposed song ("cuts 23 s, holds 8.6 s" against "cuts 5.1 s, holds 2.3 s"). The table has one row per synced line: the section, the first four words, the bars on the sheet and on the record, the change ("removed 1 bar of G", "added 1 bar of Am", "matches") and how sure the count is. Lines left alone are amber and say why.

**Accept** saves the song, works the sync out again and reloads the page. **Discard** forgets the result. **Undo last fix** is shared with the rhythm card and restores the newest backup.

## How it works

The planner is `src/lib/structure/fit.ts`. It has no I/O and is unit-tested with synthetic songs.

1. **Segments.** Every usable sync tap (`usableTaps()`, the same anchors the player uses) starts a segment that runs to the next tap. When the song ends on a tapped line, `end` closes a last segment.
2. **Bars on the record.** A segment's record length in bars is its seconds over `16 × slot seconds × overall`, where `overall` is the record's tempo factor from `buildSyncTiming()`. When beats are available (`onsets.json`, or Auto-sync's analysis), the beats between the two taps give a second count. The planner uses it when it is nearer a whole number of bars than the clock's count and within half a bar of it. The difference from the sheet is rounded to whole bars.
3. **Left alone and flagged:**
   - the count is 0.3 to 0.7 of a bar from whole. When two such neighbours add up to the sheet's bars, the report blames the sync tap between them instead;
   - either tap's line matched under 60% of its words in Auto-sync (from re-running `alignSong()` on the cached words);
   - the last segment would lose bars. `end` is where the singing stops, so the ringing bars after it are kept;
   - the edit would break `validateSong(song, { strict: true })` in a way the song didn't before, usually by leaving a line fewer bars than its words need (one bar per 8 words).
4. **Removing bars.** Bars come off the end of the segment, which is the end of its last line. For the instrumental intro before the first sung line they come off the start, so the intro still leads into the first line as on the record.
5. **Adding bars.** One bar of the segment's first sung line is repeated per extra bar. Each extra bar goes to the chord whose words are most crowded: the words under it in the lyric (from its `pos` to the next chord's) per bar it already has. In "Am G G" with four words under Am and five under G, Am gets the bar and the line becomes "Am Am G G". Without words to go by, the line's first chord gets it. The repeated bar is the line's bar (counted from `fromSlot`) holding that chord's last slot. Notes are copied exactly and never invented.
6. **Writing it.** Edits are slot ranges per arrangement pass (`PassOp`), applied by `editRiff()`. A riff played on one pass is edited in place. A riff shared by several passes gets a variant for each edited pass, with id `<riff>@<pass>` and name `<riff name> (pass N)`. That pass's arrangement entry and lines point at the variant, and the other passes keep the original. Line `fromSlot`/`toSlot` move with the edit (`mapSlot()`). Chords over a removed bar leave the line's chord list. A copied chord that starts on the chord already playing merges into it, so the lyric's chord positions stay where they were. Every lyric is kept, and every line keeps its section and index, so sync taps still point at the right lines.

`timingTotals()` predicts how much synced playback has to cope, as seconds cut, seconds held, and how many segments need a cut or hold of more than a quarter beat. It comes from `buildSyncTiming()` and `segmentStats()`, with the sync re-derived for the proposed song.

## After Accept

`POST .../structure/[id]/accept` backs up `song.json` with its `sync.json` (as `versions/<time>.json` and `versions/<time>.sync.json`), saves the new song, then re-runs `alignSong()` on the new song with the words Auto-sync cached in `audio/<videoId>/analysis-vocals.json` (or `analysis.json`) and saves that as `sync.json`. A hand-tapped sync is replaced too. When no words are cached, the old sync stays, and the reply says "Re-sync to refresh timing". Undo restores the backed-up sync together with the song.

## Limits

- Whole 4/4 bars only. A line that doesn't start on a beat isn't cut.
- A sync tap in the wrong place looks like a wrong number of bars. The neighbour check catches the common case, where one line looks half a bar short and the next half a bar long. Fix the tap on the Sync screen and run the fit again.
- Pickups count toward a line's words for the one-bar-per-8-words rule, so a line sung mostly over the bar before can't lose a bar even when the record plays one bar for it.

## API

| Route | |
|---|---|
| `POST /api/songs/[slug]/structure` | Starts a fit → `{id}`. 400 `needs_sync` without a sync. |
| `GET /api/songs/[slug]/structure` | `{synced, running, pending, versions}` |
| `GET /api/songs/[slug]/structure/[id]/events` | SSE: `step` events (`read`, `measure`, `plan`), then `report` and `done`, or `error` |
| `POST /api/songs/[slug]/structure/[id]/accept` | Backup, save, re-sync → `{saved, backup, resynced, note?}`. 409 if `song.json` changed since the fit. |
| `DELETE /api/songs/[slug]/structure/[id]` | Discards the fit |
| `POST /api/songs/[slug]/versions` | Undo, shared with the rhythm fix |

## Files

```
src/lib/structure/fit.ts        measuring, planning, riff edits, playback totals (pure)
src/lib/structure/run.ts        the job, the result waiting for review (audio/structure.json), cached analysis, re-sync
src/lib/structure/jobs.ts       in-memory job registry
src/lib/rhythm/versions.ts      song.json (and sync.json) backups and undo
src/components/structure/StructureFitPanel.tsx
catalogue/pages/structure.html  the mock
```
