import type { Category, Meta, Song } from "@/lib/song/schema";

/** All categories in display order. Mirrors CategorySchema. */
export const CATEGORIES: readonly Category[] = [
  "fingerpicking",
  "strumming",
  "arpeggios",
  "riffs",
  "percussive",
  "chord-melody",
];

const CATEGORY_LABELS: Record<Category, string> = {
  fingerpicking: "Fingerpicking",
  strumming: "Strumming",
  arpeggios: "Arpeggios",
  riffs: "Riffs",
  percussive: "Percussive",
  "chord-melody": "Chord melody",
};

export const categoryLabel = (c: Category) => CATEGORY_LABELS[c] ?? c;

const STANDARD = ["E", "A", "D", "G", "B", "E"];

export function isStandardTuning(tuning: readonly string[]): boolean {
  return tuning.length === 6 && tuning.every((n, i) => n === STANDARD[i]);
}

/** "standard" or "D A D G B E". */
export function tuningLabel(tuning: readonly string[]): string {
  return isStandardTuning(tuning) ? "standard" : tuning.join(" ");
}

export const capoLabel = (capo: number) =>
  capo > 0 ? `capo ${capo}` : "no capo";

/** "capo 1 · B♭m · 76 bpm" (library card). */
export function cardMetaLine(meta: Meta): string {
  return `${capoLabel(meta.capo)} · ${meta.key} · ${meta.bpm} bpm`;
}

/** "standard · capo 1 · B♭m · 76 bpm" (song header). */
export function headerMetaLine(meta: Meta): string {
  return `${tuningLabel(meta.tuning)} · ${cardMetaLine(meta)}`;
}

/** 1 → "1st", 2 → "2nd", 11 → "11th". */
export function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** True when the song was imported within the last 24 hours. */
export function isNew(meta: Meta, now: number): boolean {
  const t = Date.parse(meta.importedAt);
  return Number.isFinite(t) && now - t >= 0 && now - t < DAY_MS;
}

/** Riff id → riff name, falling back to the id. */
export function riffName(song: Song, riffId: string): string {
  return song.riffs.find((r) => r.id === riffId)?.name ?? riffId;
}

/** Chord names in the order they first appear in the chord table. */
export const chordNames = (song: Song) => Object.keys(song.chords);

/** "here-without-you-3-doors-down" → "Here Without You 3 Doors Down". */
export function prettifySlug(slug: string): string {
  return slug
    .split("-")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/** A name for a song that couldn't be read: "Title · Artist" from what's left of its meta, else the folder name. */
export function brokenSongTitle(slug: string, hint?: { title?: string; artist?: string }): string {
  if (hint?.title) return hint.artist ? `${hint.title} · ${hint.artist}` : hint.title;
  return prettifySlug(slug);
}

/** The original link of a song, if it came from one. File imports have a file name instead. */
export function sourceUrl(source: string | undefined): string | undefined {
  if (!source) return undefined;
  try {
    const u = new URL(source);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}
