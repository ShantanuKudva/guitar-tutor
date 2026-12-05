# Song format

Each song is a `song.json` file in `data/songs/<slug>/`. The zod schema in `src/lib/song/schema.ts` defines it. The Library, the player, the import agent's `save_song` tool and the save route all validate against the same `SongSchema`.

A song has five top-level fields: `meta`, `chords`, `riffs`, `arrangement` and `sections`.

Two orderings matter, and they differ:

- Riff `rows` and chord `frets` and `fingers` are **high e first**: e, B, G, D, A, E.
- `meta.tuning` is **low to high**: E, A, D, G, B, E.

Fret numbers in riffs and chord shapes count from the capo. With a capo on fret 1, tab fret 2 is real fret 3.

## `meta`

| Field | Type | Rule |
|---|---|---|
| `title` | string | Required, not empty |
| `artist` | string | Required, not empty |
| `instrument` | `"acoustic"` or `"electric"` | |
| `categories` | array | At least one of `fingerpicking`, `strumming`, `arpeggios`, `riffs`, `percussive`, `chord-melody` |
| `difficulty` | integer | 1 to 5 |
| `tuning` | array of 6 note names | Low string to high. Each name is a letter A to G with an optional `#`, `b`, `♯` or `♭` |
| `capo` | integer | 0 to 12. 0 means no capo |
| `key` | string | For example `"Am"` or `"B♭m"` |
| `bpm` | integer | 30 to 240 |
| `source` | string | The URL or file name the song came from |
| `importedAt` | string | ISO 8601 date-time |
| `estimated` | array of strings | Optional. Names of fields Claude guessed, such as `["bpm"]`. The review screen flags them. |

## `chords`

An object that maps each chord name to a shape. Every chord name used in a riff or a lyric line must be a key here.

| Field | Type | Rule |
|---|---|---|
| `frets` | array of 6 | High e first. An integer 0 to 24 counted from the capo, or `null` for a muted string. 0 is open. |
| `fingers` | array of 6 | High e first. 0 is no finger, 1 is the index finger, 4 is the pinky. |
| `barre` | integer | Optional. The barre fret, 1 to 24, counted from the capo. |

## `riffs`

A list of the song's distinct musical parts. There must be at least one.

| Field | Type | Rule |
|---|---|---|
| `id` | string | Unique within the song, for example `"intro"` |
| `name` | string | Display name, for example `"Intro / verse"` |
| `rows` | array of 6 strings | Tab lines, high e first, all the same length |
| `chords` | array of `{ name, col }` | At least one. `col` is the character column in `rows` where the chord starts. Columns must increase and fall inside the rows. |
| `slots` | array of integers | How many 16th notes each chord lasts. One entry per chord, each at least 1. |

### Reading tab rows

The parser in `src/lib/music/tab.ts` reads each row character by character.

- A digit is a fret. Two digits in a row make one two-digit fret, so `12` is fret 12.
- A digit right after a two-digit fret starts a new fret, so `1215` is fret 12 then fret 15. On the strict grid a two-digit fret takes its own slot and the next one, and the following slot can hold the next note.
- Any other character, such as `-` or `|`, is spacing.
- Digits in the same column on different strings sound together.

### The 16th-note slot rule

Columns in a tab row show order, not timing. The `slots` array sets the timing.

Each chord owns the columns from its `col` up to the next chord's `col`. The last chord owns the columns up to the end of the row. The parser spreads the notes in a chord's columns evenly across that chord's slots and rounds each to a whole slot. If rounding puts two notes on the same slot, the later one moves to the next slot.

A bar of 4/4 is 16 slots, half a bar is 8 and a beat is 4. A riff's slots must add up to a multiple of 4, so it ends on a beat. Pick slot counts so chord changes land on beats.

In the seed song's `study` riff, `slots` is `[16, 8, 8, 16, 8, 8]`. The riff is 64 slots long, four bars, and its chords change on slots 0, 16, 24, 32 and 48.

### Slides

Write `/` directly before a fret to slide into it. In `1/3` the player picks fret 1, then slides to fret 3 without picking again. The parser records the starting fret as the last fret played on that string, or 0 if there was none. The player glides the pitch, and the fretboard draws an arrow.

## `arrangement`

The order riffs are played in for the whole song, one entry per time through a riff. There must be at least one entry.

| Field | Type | Rule |
|---|---|---|
| `riffId` | string | Must match a riff `id` |
| `dynamic` | string | One of `pp`, `p`, `mp`, `mf`, `f`, `ff` |

Each entry is called a pass. Pass 0 is the first entry, pass 1 the second, and so on. The same riff can appear in many passes with different dynamics. The seed song plays `study` three times at `mp`, then `lift`, `turn` and `lift` at `f`, then `close` at `mf`.

The dynamic sets the overall volume of that pass. See [player.md](player.md) for the gain values.

## `sections`

The lyric sheet, in order. Each section has a `name`, such as `"Verse 1"`, and a list of `lines`.

| Field | Type | Rule |
|---|---|---|
| `chords` | array of `{ name, pos }` | Chord names over the lyric. `pos` is the character position in `lyric` where the chord sits. |
| `lyric` | string | The words of the line. `""` for an instrumental line. |
| `riffId` | string | The riff played under this line |
| `pass` | integer | Index into `arrangement` |
| `fromSlot` | integer | First slot of the riff this line covers |
| `toSlot` | integer | The slot where the line ends. The line covers `fromSlot` up to but not including `toSlot`. |

### How lines link to riff passes

A line points at one stretch of one pass. During playback the player knows the current pass and slot, and `lineAt()` in `src/lib/music/timeline.ts` finds the line whose `pass` matches and where `fromSlot ≤ slot < toSlot`. That line is highlighted on the lyric sheet. Clicking a line moves the player to its pass and to the first note at or after `fromSlot`.

A 64-slot riff under two lyric lines splits into slots 0 to 32 and 32 to 64. Passes with no lines still play. They just don't highlight anything.

## Validation rules

Beyond the field types above, `SongSchema` checks these cross-field rules:

- Riff ids are unique.
- Each riff's `slots` add up to a multiple of 4.
- Each riff has one `slots` entry per entry in `chords`.
- All six `rows` in a riff have the same length.
- Each riff chord's `col` is greater than the previous chord's and less than the row length.
- Every chord name in a riff or a lyric line is defined in `chords`.
- Every `arrangement` entry names a riff that exists.
- Every line's `riffId` names a riff that exists.
- Every line's `pass` is a valid index into `arrangement`, and that entry plays the same riff as the line's `riffId`.
- `fromSlot` is less than `toSlot`, and `toSlot` is no more than the riff's total slots.

Errors come back as one line each, with a path:

```
riffs[2].slots: chord slots add up to 18, expected a multiple of 4
sections[0].lines[0].toSlot: toSlot 20 is past the end of riff "turn" (18 slots); expected 0 ≤ fromSlot < toSlot ≤ 18
```

The import agent reads these messages and fixes the song, so they name the field and the expected value.

Derived values are never stored. Note names, sounding pitch with the capo, event slots and the timeline are computed in `src/lib/music/`.

## Import-only rules

`ImportSongSchema` adds two rules on top of `SongSchema`. They run when Claude calls `save_song` and when a reviewed import is saved. Songs already in `data/` load with `SongSchema`, so tightening these rules never stops a saved song from opening.

- A line's chords must be the riff's chords inside `[fromSlot, toSlot)`, in order. A line may start part-way through a chord, and then listing that carried-over chord is optional.
- A line with more than 3 words needs about one bar per 8 words: `16 × ceil(words / 8)` slots.

The importer also compares lyric coverage with the source. For an Ultimate Guitar link it counts the sung lines in the tab (`countLyricLines` in `src/lib/tutor/import.ts`). If the song keeps fewer than 80% of them, `save_song` rejects it and tells Claude to put the lines back and change riffs or slot ranges instead.

These rules are what keep the lyric highlight on the right words during playback. They push Claude to add riff variants such as `verse-a` and `verse-b` when a section's chord pattern changes, instead of stretching one riff over lines it doesn't fit.

## Guitar Pro and MusicXML imports

Guitar Pro files (`.gp`, `.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp7`) and MusicXML files (`.xml`, `.musicxml`, `.mxl`) don't go through Claude's `save_song` loop. `convertScore()` in `src/lib/import/guitarpro.ts` parses them with alphaTab and writes the song itself. The result always passes `validateSong(song, { strict: true })`. These are the mapping rules.

### Track

The importer uses the first track with a 6-string, non-percussion staff that has notes. A name with "acoustic" wins over one with "guitar", "rhythm" or "gtr". Names with "bass", "drum", "vocal", "piano" or "key" come last. When the file has more than one track, a warning names the track used, for example `Used track 'Acoustic Guitar' (2 of 4)`.

### Meta

| Field | Source |
|---|---|
| `title`, `artist` | The score's title and artist. No title falls back to the file name, and no artist becomes "Unknown artist". Both are then listed in `estimated`. |
| `instrument` | The Import dialog's choice, otherwise `"acoustic"` |
| `bpm` | The first tempo in the file, kept within 30 to 240. A warning says when the tempo changes later. |
| `capo` | The staff's capo |
| `tuning` | The staff's tuning, low to high |
| `key` | The key signature. C major counts as no key, since it is the default. Without one, the key is the first chord moved up by the capo, and `key` is listed in `estimated`. |
| `categories`, `difficulty` | A guess from note density, then replaced by a short Claude call. Always listed in `estimated`. |

alphaTab numbers strings from the lowest, string 1 being low E, and frets count from the capo. Rows are high e first, so a note on alphaTab string `n` goes to row `6 − n`.

### Rhythm grid

alphaTab gives each beat its start inside the bar in MIDI ticks, 960 to a quarter note. The importer divides by 240 to get the 16th-note slot and rounds to the nearest whole slot. In note values that is whole = 16, half = 8, quarter = 4, eighth = 2 and 16th = 1, with a dot adding half again (`durationToSlots()`).

- Triplets and other tuplets land between slots and are rounded. A warning gives the count.
- Notes faster than a 16th are rounded the same way. If two notes then fall on the same slot of the same string, the first one stays and a warning counts the merged ones.
- A bar is `numerator × 16 / denominator` slots: 16 for 4/4, 12 for 3/4 and 6/8. A time signature that doesn't divide evenly is rounded, with a warning.
- Grace notes, muted (x) notes and tied continuations are not written. A tied note just keeps ringing.

### Riffs

Bars are played in order with repeats and alternate endings expanded. D.S. and coda jumps are not followed. The bars are then cut into riffs at every section marker, at every repeat jump, and every 4 bars. Two stretches with identical rows and chords become one riff that appears several times in the arrangement.

Rows use the strict grid: a `--` lead-in, one character per slot and a closing `|`. A two-digit fret takes its slot and the next one, and on the last slot it replaces the closing `|`. A slide is a `/` in the slot before the target fret, taken from alphaTab's shift and legato slides and slide-ins. Some notes can't be written without changing what the parser reads: a note on the second character of a two-digit fret, or a note one 16th after a one-digit fret on the same string. Those notes are left out, and a warning counts them. A riff that doesn't end on a beat, such as one bar of 5/8, gets rests added at the end.

Riff ids come from the section marker, for example `verse` and `verse-2`. Without markers they are `part-1`, `part-2` and so on. The name lists the chords, as in `Verse · Am F G C`.

### Chords

When the file has chord symbols on beats, each symbol starts a chord at that beat and lasts until the next one. Otherwise each bar gets one chord, named from the pitch classes of its notes by `nameChord()`: major, minor, 7, m7 or maj7 when every chord tone is present and the chord explains most of the notes, a power chord such as `E5` when only the root and fifth are clear, and otherwise the previous chord. Names are chord shapes, so the capo is not added. A bar that repeats the previous chord doesn't start a new chord entry. A riff that opens on silence uses `N.C.`, whose shape has every string muted.

The file's chord diagrams give the shapes when it has them. Otherwise the importer takes the most common fret on each string while that chord plays, with `null` for strings it doesn't use and fingers all 0. Generated names or shapes add `chords` to `estimated` and a warning.

### Dynamics

Each pass gets the most common note dynamic in its bars: ppp and softer become `pp`, fff and louder become `ff`, accents such as sf and fz become `f`. Guitar Pro gives every note `f` when the author set no dynamics, so if the whole track has one dynamic every pass gets `mf`.

### Sections and lines

Each section marker starts a section. A marker that comes back, such as a repeated verse, starts a new one, and the importer numbers repeated names: `Verse 1`, `Verse 2`. Without markers, sung and instrumental passes are grouped apart, at most 4 passes to a section, and named `Part 1` or `Instrumental 1`.

Lyrics come from the chosen track's first voice. The first time through a repeat uses lyric verse 1, the second time verse 2. A sung pass is split into lines of 2 bars each. A line gets more bars when its words need them under the import rules above, and empty stretches next to each other are joined. A syllable that ends in `-` joins the next one into a word, otherwise syllables are separated by spaces. MusicXML syllable joins are not kept, so each syllable shows as its own word. Each chord change in a line sits at the position of the first syllable at or after it. A pass without lyrics gets one instrumental line covering the whole riff, with chord positions set to the slot offset.

## `sync.json`

A song can have a `sync.json` next to its `song.json` in `data/songs/<slug>/`. It holds the times, measured against the real recording, at which each lyric line starts. It's separate from `song.json` so the song schema stays the same, and re-importing a song leaves it alone. Auto-sync writes it when you accept its result. `PUT /api/songs/[slug]/sync` also saves one, and Clear sync in the player deletes it. See [player.md](player.md) for how the player uses it.

```json
{
  "version": 1,
  "createdAt": "2026-12-05T10:00:00.000Z",
  "lines": [
    { "section": 0, "line": 0, "start": 4.1 },
    { "section": 1, "line": 0, "start": 20.3 }
  ],
  "end": 92.5
}
```

| Field | Type | Rule |
|---|---|---|
| `version` | `1` | |
| `createdAt` | string | ISO 8601 date-time |
| `lines` | array | One entry per timed line, in the order the song plays them |
| `lines[].section` | integer | Index into `sections` |
| `lines[].line` | integer | Index into that section's `lines` |
| `lines[].start` | number | Seconds from the start of the recording, 0 or more |
| `end` | number | Optional. Seconds from the start of the recording when the last line ends |

`SongSyncSchema` in `src/lib/music/sync.ts` checks this shape. The store treats a file that fails it as no sync and logs a warning. The PUT route also rejects entries that point at lines the song doesn't have. When the player reads a sync, it skips entries for missing lines and starts that don't move forward in time, so a sync made before a re-import still loads.

## Example

A trimmed version of `seed/songs/capo-study-no-1/song.json` with one riff played twice. It passes the schema.

```json
{
  "meta": {
    "title": "Capo Study No. 1",
    "artist": "Guitar Tutor",
    "instrument": "acoustic",
    "categories": ["fingerpicking", "arpeggios"],
    "difficulty": 2,
    "tuning": ["E", "A", "D", "G", "B", "E"],
    "capo": 1,
    "key": "B♭m",
    "bpm": 76,
    "source": "Original demo bundled with Guitar Tutor",
    "importedAt": "2026-12-05T00:00:00.000Z"
  },
  "chords": {
    "F": { "frets": [1, 1, 2, 3, 3, 1], "fingers": [1, 1, 2, 4, 3, 1], "barre": 1 },
    "G": { "frets": [3, 0, 0, 0, 2, 3], "fingers": [4, 0, 0, 0, 1, 2] }
  },
  "riffs": [
    {
      "id": "turn",
      "name": "Turn · F G",
      "rows": [
        "--------------3----|",
        "------1-----0---0--|",
        "----2---2----------|",
        "-------------------|",
        "-------------------|",
        "--1-------3--------|"
      ],
      "chords": [
        { "name": "F", "col": 2 },
        { "name": "G", "col": 10 }
      ],
      "slots": [8, 8]
    }
  ],
  "arrangement": [
    { "riffId": "turn", "dynamic": "mp" },
    { "riffId": "turn", "dynamic": "f" }
  ],
  "sections": [
    {
      "name": "Turn",
      "lines": [
        {
          "chords": [{ "name": "F", "pos": 0 }, { "name": "G", "pos": 10 }],
          "lyric": "",
          "riffId": "turn",
          "pass": 0,
          "fromSlot": 0,
          "toSlot": 16
        },
        {
          "chords": [{ "name": "F", "pos": 0 }, { "name": "G", "pos": 10 }],
          "lyric": "",
          "riffId": "turn",
          "pass": 1,
          "fromSlot": 0,
          "toSlot": 16
        }
      ]
    }
  ]
}
```

The `turn` riff is one bar of 16 slots. F owns columns 2 to 9 and G owns column 10 to the end. The F bass note at column 2 lands on slot 0, and the G bass note at column 10 lands on slot 8, the third beat. The second pass plays the same notes louder, at `f`.
