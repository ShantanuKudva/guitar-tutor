# Auto-sync from YouTube

Auto-sync checks a song's timing against the real record. You paste a YouTube link (or pick one of the suggested uploads), and the app:

1. downloads the audio with yt-dlp,
2. splits the vocals out with Demucs,
3. finds every sung word with Whisper,
4. finds the beat and the tempo with librosa,
5. matches the words to the song's lyric lines and shows a drift report.

You check the report and accept it or throw it away. Accepting writes `data/songs/<slug>/sync.json`, so playback follows the record, and keeps the record's vocals so they can play along with the guitar. Until you accept, nothing about the song changes. Without a sync the song plays at its own tempo exactly as before.

Everything runs on your computer. No audio, lyrics or transcripts leave it, apart from yt-dlp fetching the video from YouTube.

> Downloading from YouTube is against YouTube's Terms of Service. This feature is for personal, local use with music you have the right to listen to. Don't share the downloaded audio.

## Setup

```sh
brew install yt-dlp ffmpeg python python@3.12
bash tools/audio/setup.sh
```

`setup.sh` creates two Python environments and downloads both models up front:

- `.venv-audio` (Homebrew's default Python) with mlx-whisper and librosa, for words and beats.
- `.venv-demucs` (Python 3.12) with Demucs and PyTorch, for the vocals. Demucs doesn't install on Python 3.15 yet (its `sphn` dependency has no wheel), so it gets its own environment.

The models are about 1.6 GB (Whisper `large-v3-turbo`, in `~/.cache/huggingface`) and 80 MB (Demucs `htdemucs`, in `~/.cache/torch`). If you skip `setup.sh`, the first Auto-sync downloads them and the step says so: "Downloading the speech model, first time only (1.1 of 1.6 GB)".

See [tools/audio/README.md](../tools/audio/README.md) for installing by hand. Both venvs are git-ignored.

If yt-dlp is missing, Auto-sync says "Install yt-dlp with `brew install yt-dlp`". If Demucs is missing or fails, Auto-sync still works on the full mix and the report says "Vocals aren't available for this song". If yt-dlp starts failing on YouTube changes, `brew upgrade yt-dlp` usually fixes it.

## Using it

- **From the Play view:** **Auto-sync from YouTube** near the transport opens the panel. With the link field empty it suggests up to three uploads of the song, with the artist's own upload (its channel, VEVO or "- Topic", about the right length) picked first.
- **When importing a sheet:** the review step has a **Recording for timing** section with the same suggestions, plus **Paste another link** and **Skip**. With a video picked, **Save to Library** saves the song, starts Auto-sync and opens the song page with the panel following the progress (`/songs/<slug>?autosync=<jobId>`). Skip saves exactly as before.

The panel shows each step live (Downloading the audio, Separating the vocals, Finding the words, Finding the beat, Matching lines to the record). A step that has been quiet for 20 seconds shows "Still working…" with the time so far. Only one song is analysed at a time; a second one waits with "Waiting for another song's analysis to finish", because Whisper and Demucs each use most of a 16 GB machine.

The drift report starts with a summary such as "Record is 74 bpm, song is 72. Average drift 1.8 s. 3 lines need a check." Below it is one row per line: section, the first four words, app time → record time, the drift (green under 0.5 s, amber under 2 s, red above), how far the start moved to land on a beat, and how many of the line's words were heard. Lines that need a check are highlighted.

**Accept** writes the sync. Tick **Use the record's tempo** to also get the record's bpm back for the player. Auto-sync never edits `song.json`. **Discard** forgets the result and deletes that video's download.

Once a sync is accepted, **Fix rhythm from recording** (in Chords & map) can use the same download to put each riff note on the 16th the record plays it on. See [rhythm.md](rhythm.md).

## How the matching works

The matching lives in `src/lib/sync/align.ts` and has no I/O, so it is unit-tested with made-up songs.

1. **Lines in playing order.** Every lyric line, instrumental ones included, gets its app start: its absolute 16th-note slot times the seconds per slot at the song's bpm. That is the default musical timing, unchanged.
2. **Words.** Lyric words and Whisper's words are lowercased, stripped of accents and punctuation, and contractions are joined ("don't" → "dont").
3. **Monotonic alignment.** A Needleman-Wunsch style dynamic programme lines the two word lists up. Words match when their Levenshtein similarity is 0.75 or more (short words must match exactly). Skipping a heard word is cheap (fillers, ad-libs, backing vocals) and skipping a lyric word costs more. The alignment can only move forward, so repeated choruses map in order.
4. **Time prior.** A second pass adds a small penalty for matching a word far from where a straight-line fit of the first pass expects it. When the singer repeats a chorus more often than the sheet, the right copy wins.
5. **Line starts.** A line starts at its first heard word minus 0.15 s. If its first words weren't heard, the start is backed off by their typical length.
6. **Chord anchor.** When the line has chords, the start is anchored to the word under its first chord instead, since the chord change is what you play. A sung pickup ("A hundred…" with the chord on "hundred") then doesn't pull the change early. If that chord is at the start of the line, the start is the word's time; otherwise it is the word's time minus the slots before the chord at the record's tempo.
7. **Beat snap.** Each start moves to a beat within ±0.35 s. If several beats are that close, it takes the one that keeps a whole number of bars since the previous line. The beat tracker sometimes runs at about twice the line tempo (double time). Then only every other beat counts: the even or odd half, whichever sits closer to the line starts overall, so no line lands on an off-beat. The report shows the shift in milliseconds.
8. **Gaps.** Lines with fewer than 40% of their words heard are placed between their neighbours, in proportion to their slots, and flagged. An instrumental intro that opens the song starts at the first beat (or 0). Other instrumental lines (breaks, solos, outros) are placed by the music: the report shows them in proportion to their slots, marked "placed by the music", and they aren't written to `sync.json`. The guitar keeps playing after the singer stops, so pinning a break to the last sung word would rush the line before it.
9. **End.** `end` is written only when the song ends on a sung, matched line: its last heard word or the end of its bars at the record's tempo, whichever is later.
10. **Tempo.** The record's tempo comes from where the lines fall (a straight-line fit of record time against app time) when there are enough of them, otherwise from librosa's beat tracker. The beat tracker's tempo is folded by ½ or 2 to the octave nearest that.

Starts are kept strictly increasing and written in the `sync.json` format (`{ version: 1, createdAt, lines: [{ section, line, start }], end? }`).

## Files

```
tools/audio/analyze.py           Whisper words + librosa beats → JSON
tools/audio/separate.py          Demucs vocals → vocals.m4a
tools/audio/setup.sh             both venvs and both models
src/lib/sync/youtube.ts          link checks, yt-dlp download and search, friendly errors
src/lib/sync/analyze.ts          runs the Python scripts, parses their progress
src/lib/sync/align.ts            the matching (pure)
src/lib/sync/run.ts              the pipeline, queue, heartbeat and files on disk
src/lib/sync/jobs.ts             in-memory job registry
src/components/sync/             AutoSyncPanel, AutoSyncDialog, VideoSuggestions
```

On disk, under the git-ignored `data/` folder:

```
data/songs/<slug>/audio/<videoId>/audio.m4a       the download (about 4 MB for a 4-minute song)
data/songs/<slug>/audio/<videoId>/vocals.m4a      the vocals stem (about 4 MB at 128 kbps)
data/songs/<slug>/audio/<videoId>/analysis*.json  words and beats, reused on the next run
data/songs/<slug>/audio/autosync.json             a result waiting for review (survives a restart)
data/songs/<slug>/audio/vocals.m4a, vocals.json   the accepted record's vocals, for the player
```

Re-running Auto-sync on the same video reuses the download, the vocals and the analysis, so it takes a second or two.

## API

| Route | Does |
| --- | --- |
| `POST /api/songs/[slug]/autosync` `{url}` | Starts a run → `{id}` |
| `GET /api/songs/[slug]/autosync` | `{running, pending}`: a run in progress and a result waiting for review |
| `GET /api/songs/[slug]/autosync/[id]/events` | Server-sent events: `step` (download, separate, transcribe, beats, align), then `report` and `done`, or `error` `{message, retryable}` |
| `POST /api/songs/[slug]/autosync/[id]/accept` `{useRecordTempo?}` | Writes `sync.json` and keeps the vocals → `{sync, vocals, bpm?}` |
| `DELETE /api/songs/[slug]/autosync/[id]` | Stops or discards a run and deletes its download (unless it is the accepted record) |
| `GET /api/songs/[slug]/audio` | `{vocals, duration}` for the accepted record |
| `GET /api/songs/[slug]/audio/vocals` | The vocals as `audio/mp4`, with HTTP Range support for seeking |
| `GET /api/youtube/search?artist=&title=[&seconds=]` | Up to three ranked suggestions `{results: [{id, url, title, channel, duration, thumbnail, official}]}` |

## Timing on an M4 (16 GB)

Measured on a 3:56 song: download 13 s, vocal separation 60 s, Whisper 23 s on the vocals, beats 1.5 s, matching under 50 ms. That's about a minute and a half end to end, or a second or two when the same video runs again. The very first run also downloads the speech model (1.6 GB), which took about 3 minutes here.

Disk use per song is about 10 MB: the download and the vocals stem are around 4 MB each, the rest is JSON. The models take about 1.7 GB in total, shared by all songs.
