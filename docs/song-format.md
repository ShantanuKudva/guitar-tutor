# Song format

Each song is a `song.json` file in `data/songs/<slug>/`. The zod schema in `src/lib/song/schema.ts` defines it. The Library, the player, the import agent's `save_song` tool and the save route all validate against the same `SongSchema`.

A song has a `formatVersion` and five more top-level fields: `meta`, `chords`, `riffs`, `arrangement` and `sections`. This page describes format version 2, where each riff stores its notes as data. Version 1 stored ASCII tab rows instead. [v1 migration](#v1-migration) at the end explains the change.

| Field | Type | Rule |
|---|---|---|
| `formatVersion` | `2` | Written on every save. A file without it is read as version 2 when its riffs have `notes`, and migrated when they have `rows`. |

Two orderings matter, and they differ:

- A note's `string` and a chord shape's `frets` and `fingers` are **high e first**: string 0 is the high e, string 5 the low E.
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
| `length` | integer | The riff's length in 16th-note slots. A multiple of 4, so the riff ends on a beat. |
| `chords` | array of `{ name, slot }` | At least one. `slot` is where the chord starts. The first chord starts at slot 0, slots increase, and each is less than `length`. |
| `notes` | array of notes | Every note in the riff, sorted by slot, then string. Can be empty for a silent riff. |

### Slots

A slot is one 16th note. A bar of 4/4 is 16 slots, half a bar is 8 and a beat is 4. Slot 0 is the riff's first downbeat. In a bar that starts at slot 0, beat 2 is slot 4, the "and" of beat 2 is slot 6, beat 3 is slot 8 and beat 4 is slot 12. The second bar starts at slot 16.

A chord lasts from its `slot` to the next chord's slot, and the last chord lasts to `length`. In the seed song's `study` riff the chords start on slots 0, 16, 24, 32, 48 and 56, and `length` is 64, four bars.

### Notes

| Field | Type | Rule |
|---|---|---|
| `slot` | integer | The 16th note the note starts on, from 0 to `length − 1` |
| `string` | integer | 0 is the high e, 5 the low E |
| `fret` | integer | 0 to 24, counted from the capo. 0 is open. |
| `slide` | `{ from }` | Optional. The note is reached by sliding from fret `from` on the same string. It isn't picked again. |
| `tie` | boolean | Optional. The note is held over from the previous note on that string. It isn't picked again. |
| `mute` | boolean | Optional. A muted (x) note: a short, quiet, pitchless hit. |

Notes that sound together share a slot, one note per string. Two notes on one string at the same slot are an error. Two notes on one string in neighbouring slots are fine, and so is any two-digit fret, because nothing is written as text.

```json
{
  "id": "lick",
  "name": "Lick · Am",
  "length": 16,
  "chords": [{ "name": "Am", "slot": 0 }],
  "notes": [
    { "slot": 0, "string": 4, "fret": 0 },
    { "slot": 0, "string": 0, "fret": 12 },
    { "slot": 1, "string": 0, "fret": 10 },
    { "slot": 2, "string": 1, "fret": 1, "slide": { "from": 0 } },
    { "slot": 4, "string": 5, "fret": 0, "mute": true }
  ]
}
```

### Slides

The player picks the note before a slide as usual, then glides the ringing string's pitch to the slide's fret without picking it again. The fretboard draws an arrow. `from` is normally the fret the string was last playing.

### Displayed tab

The tab under the fretboard is drawn from the notes by `renderTab()` in `src/lib/music/render.ts`. It has a `--` lead-in, one column per slot and a closing `|`. A column is as wide as its widest cell, so a slot with a two-digit fret is two characters wide and the other strings get `-` padding there. A muted note shows as `x`, a tie as the fret in brackets, and a slide's `/` sits just before the note. Chord names sit above the column of their slot. The text is only for display and is never stored.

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
- Each riff's `length` is a multiple of 4.
- Each riff's first chord starts at slot 0, chord slots increase, and every chord slot is less than `length`.
- Each riff's notes are sorted by slot, then string, every note's slot is less than `length`, and no two notes share a slot on the same string.
- Every chord name in a riff or a lyric line is defined in `chords`.
- Every `arrangement` entry names a riff that exists.
- Every line's `riffId` names a riff that exists.
- Every line's `pass` is a valid index into `arrangement`, and that entry plays the same riff as the line's `riffId`.
- `fromSlot` is less than `toSlot`, and `toSlot` is no more than the riff's `length`.

Errors come back as one line each, with a path:

```
riffs[2].length: length 18 is not a multiple of 4; a riff ends on a beat (a 4/4 bar is 16 slots)
riffs[0].notes[7]: two notes on string 1 at slot 12; a string plays one note at a time
sections[0].lines[0].toSlot: toSlot 20 is past the end of riff "turn" (16 slots); expected 0 ≤ fromSlot < toSlot ≤ 16
```

The import agent reads these messages and fixes the song, so they name the field and the expected value.

Derived values are never stored. Note names, sounding pitch with the capo, playback events, chord lengths, the displayed tab and the timeline are computed in `src/lib/music/`.

## Import-only rules

`ImportSongSchema` adds two rules on top of `SongSchema`. They run when Claude calls `save_song` and when a reviewed import is saved. Songs already in `data/` load with `SongSchema`, so tightening these rules never stops a saved song from opening.

- A line's chords must be the riff's chords inside `[fromSlot, toSlot)`, in order. A line may start part-way through a chord, and then listing that carried-over chord is optional.
- A line with more than 3 words needs about one bar per 8 words: `16 × ceil(words / 8)` slots.

The importer also compares lyric coverage with the source. For an Ultimate Guitar link it counts the sung lines in the tab (`countLyricLines` in `src/lib/tutor/import.ts`). If the song keeps fewer than 80% of them, `save_song` rejects it and tells Claude to put the lines back and change riffs or slot ranges instead.

Before validating, `save_song` sorts each riff's notes by slot and string. The order carries no music, so the server fixes it instead of rejecting the song. A riff Claude still sends the v1 way, with `rows`, is migrated like an old file.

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

alphaTab numbers strings from the lowest, string 1 being low E, and frets count from the capo. Song strings are high e first, so a note on alphaTab string `n` becomes string `6 − n`.

### Rhythm grid

alphaTab gives each beat its start inside the bar in MIDI ticks, 960 to a quarter note. The importer divides by 240 to get the 16th-note slot and rounds to the nearest whole slot. In note values that is whole = 16, half = 8, quarter = 4, eighth = 2 and 16th = 1, with a dot adding half again (`durationToSlots()`).

- Triplets and other tuplets land between slots and are rounded. A warning gives the count.
- Notes faster than a 16th are rounded the same way. If two notes then fall on the same slot of the same string, the first one stays and a warning counts the merged ones. Notes on neighbouring slots of one string are all kept.
- A bar is `numerator × 16 / denominator` slots: 16 for 4/4, 12 for 3/4 and 6/8. A time signature that doesn't divide evenly is rounded, with a warning.
- Grace notes, muted (x) notes and tied continuations are not written. A tied note just keeps ringing.

### Riffs

Bars are played in order with repeats and alternate endings expanded. D.S. and coda jumps are not followed. The bars are then cut into riffs at every section marker, at every repeat jump, and every 4 bars. Two stretches with identical notes and chords become one riff that appears several times in the arrangement.

Each riff's notes are written as data: one note per alphaTab note, with its slot inside the riff, string and fret. A slide (alphaTab's shift and legato slides and slide-ins) starts from the last fret on that string earlier in the riff, or 0. Nothing is left out to fit a text layout. A riff that doesn't end on a beat, such as one bar of 5/8, gets rests added at the end.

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
  "formatVersion": 2,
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
      "length": 16,
      "chords": [
        { "name": "F", "slot": 0 },
        { "name": "G", "slot": 8 }
      ],
      "notes": [
        { "slot": 0, "string": 5, "fret": 1 },
        { "slot": 2, "string": 2, "fret": 2 },
        { "slot": 4, "string": 1, "fret": 1 },
        { "slot": 6, "string": 2, "fret": 2 },
        { "slot": 8, "string": 5, "fret": 3 },
        { "slot": 10, "string": 1, "fret": 0 },
        { "slot": 12, "string": 0, "fret": 3 },
        { "slot": 13, "string": 1, "fret": 0 }
      ]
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

The `turn` riff is one bar of 16 slots. F owns slots 0 to 7 and G owns slots 8 to 15. The F bass note lands on slot 0 and the G bass note on slot 8, the third beat. The second pass plays the same notes louder, at `f`.

## v1 migration

Version 1 files stored each riff as `rows` (six tab strings, high e first), `chords` as `{ name, col }` with `col` a character column in the rows, and `slots`, the number of 16th notes each chord lasts. The player spread the notes between two chord columns evenly over that chord's slots and rounded them. That text was ambiguous. Two notes on one string in neighbouring 16ths, such as `1` then `3`, read as fret 13, and a two-digit fret took two characters.

`migrateSong()` in `src/lib/song/migrate.ts` converts a v1 song with that same parser (`parseRiffV1`), so every note keeps the slot, string and fret it played on before. Chord slots come from adding up the old `slots`, and `length` is their total. Each slide gets the `from` fret the parser worked out. `SongSchema` runs `migrateSong()` before it validates, so a v1 file still opens, a v1 song sent to `save_song` is accepted, and the next save writes version 2.
