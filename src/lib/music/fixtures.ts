// Test fixtures shared by the music tests. Not imported by app code.
import type { Riff, Song } from "@/lib/song/schema";
import { migrateRiff, riffV2toV3, type RiffV1 } from "@/lib/song/migrate";
import seed from "../../../seed/songs/capo-study-no-1/song.json";

export const seedSong = seed as unknown as Song;

export const riffById = (id: string): Riff => {
  const r = seedSong.riffs.find((x) => x.id === id);
  if (!r) throw new Error(`no riff ${id}`);
  return r;
};

// The original "demo" exercise from catalogue/pages/play.html, in the v1 tab-row format: climbs the
// neck with two-digit frets and a slide. demoRiff is the same riff migrated to v3 (ticks).
export const demoRiffV1: RiffV1 = {
  id: "demo",
  name: "Demo: lead climb",
  slots: [16, 16],
  chords: [
    { name: "Am", col: 1 },
    { name: "Am", col: 33 },
  ],
  rows: [
    "-----------------------5-8------------------------------------8/10-12-|",
    "-------------------5-8-----8-5---------------------10-13-10-----------|",
    "---------------5-7-------------7-5-------------9-12-------------------|",
    "-----------5-7---------------------7-----7-10-------------------------|",
    "-------5-7---------------------------7-8------------------------------|",
    "---5-8----------------------------------------------------------------|",
  ],
};

export const demoRiff = riffV2toV3(migrateRiff(demoRiffV1)) as Riff;
