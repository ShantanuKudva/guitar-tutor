// Search result shapes shared by the server (ug-search.ts, /api/search) and the browser.

export type VersionKind = "tab" | "chords" | "guitar-pro" | "official";

export interface SearchVersion {
  /** UG's tab id. */
  id: string;
  /** The tab page link the import pipeline reads. */
  url: string;
  kind: VersionKind;
  /** UG's version number for this song and type ("ver 2"). */
  version: number;
  /** 0 to 5. 0 when nobody has rated it. */
  rating: number;
  votes: number;
  capo?: number;
  tuning?: string;
  key?: string;
  /** "novice", "intermediate" or "advanced" when UG gives it. */
  difficulty?: string;
  /** "solo", "intro" and so on, when the version covers only part of the song. */
  part?: string;
  /** True when the version is known to carry lyrics; undefined when unknown. */
  hasLyrics?: boolean;
  /** Guitar Pro and Official versions need an Ultimate Guitar account, so they can't be imported. */
  paywalled: boolean;
}

export interface SearchSong {
  /** Stable group key: normalised artist + title. */
  key: string;
  title: string;
  artist: string;
  /** What slugify() would name this song in the Library. */
  slug: string;
  versions: SearchVersion[];
}

export interface SearchResults {
  query: string;
  songs: SearchSong[];
  /** UG's total result count across every page (all instruments). */
  total: number;
  /** Number of result pages UG has. Only the first is read. */
  pages: number;
}

export const KIND_LABELS: Record<VersionKind, string> = {
  tab: "Tab",
  chords: "Chords",
  "guitar-pro": "Guitar Pro",
  official: "Official",
};
