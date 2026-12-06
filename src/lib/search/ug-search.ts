// Reads Ultimate Guitar's search results page and turns it into songs with ranked versions.
// Pure: no fetching here (see src/app/api/search/route.ts), so it can be tested on fixtures.
import { slugify } from "@/lib/song/store";
import { isUltimateGuitarUrl, readStore } from "@/lib/tutor/ug";
import type {
  SearchResults,
  SearchSong,
  SearchVersion,
  VersionKind,
} from "./types";

export type {
  SearchResults,
  SearchSong,
  SearchVersion,
  VersionKind,
} from "./types";
export { KIND_LABELS } from "./types";

/** UG's `type` values for the guitar versions we list. Bass, ukulele, video, drums and power tabs are left out. */
const KINDS: Record<string, VersionKind> = {
  Tabs: "tab",
  Chords: "chords",
  Pro: "guitar-pro",
  Official: "official",
};

type Json = Record<string, unknown>;

const obj = (v: unknown): Json | undefined =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : undefined;
const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim() : undefined;
function num(v: unknown): number | undefined {
  const n =
    typeof v === "number"
      ? v
      : typeof v === "string" && v.trim()
        ? Number(v)
        : NaN;
  return Number.isFinite(n) ? n : undefined;
}

const norm = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

function readVersion(r: Json): SearchVersion | null {
  const kind = KINDS[str(r.type) ?? ""];
  const url = str(r.tab_url);
  // Rows without a `type` are UG's own adverts for its paid app; skip them with other instruments.
  if (!kind || !url || !isUltimateGuitarUrl(url)) return null;
  const id = num(r.id) ?? num(r.tab_id);
  const access = str(r.tab_access_type);
  const v: SearchVersion = {
    id: id !== undefined ? String(id) : url,
    url,
    kind,
    version: Math.max(1, Math.round(num(r.version) ?? 1)),
    rating: Math.min(5, Math.max(0, num(r.rating) ?? 0)),
    votes: Math.max(0, Math.round(num(r.votes) ?? 0)),
    paywalled:
      kind === "guitar-pro" ||
      kind === "official" ||
      (access !== undefined && access !== "public"),
  };
  const capo = num(r.capo);
  if (capo !== undefined && Number.isInteger(capo) && capo > 0) v.capo = capo;
  const tuningObj = obj(r.tuning);
  const tuning = str(r.tuning) ?? str(tuningObj?.value) ?? str(tuningObj?.name);
  if (tuning) v.tuning = tuning;
  const key = str(r.tonality_name);
  if (key) v.key = key;
  const difficulty = str(r.difficulty);
  if (difficulty) v.difficulty = difficulty;
  const part = str(r.part);
  if (part) v.part = part;
  // UG doesn't say outright whether a tab has lyrics. Chord sheets are lyrics with chords
  // above them, so those count; a tab only counts when a lyrics field says so.
  const lyricsField = r.has_lyrics ?? r.hasLyrics;
  if (typeof lyricsField === "boolean") v.hasLyrics = lyricsField;
  else if (lyricsField === 1 || lyricsField === 0)
    v.hasLyrics = lyricsField === 1;
  else if (kind === "chords") v.hasLyrics = true;
  return v;
}

/**
 * Practice-friendliness tier, lower is better: tabs with lyrics, then other tabs,
 * then chords, then versions that need an account.
 */
export function versionTier(v: SearchVersion): number {
  if (v.paywalled) return 3;
  if (v.kind === "tab") return v.hasLyrics ? 0 : 1;
  return 2;
}

/** Every version starts as if it had this many votes of PRIOR_RATING stars. */
const PRIOR_VOTES = 25;
const PRIOR_RATING = 3;

/**
 * Rating weighted by votes (a Bayesian average). A version with few votes sits near 3 stars,
 * and its own rating counts for more as votes come in. So 4.8 stars from 400 votes beats
 * 4.9 from 15, and a 3-star version with thousands of votes never beats a well-rated one.
 */
export function versionScore(v: SearchVersion): number {
  return (
    (v.rating * v.votes + PRIOR_RATING * PRIOR_VOTES) / (v.votes + PRIOR_VOTES)
  );
}

export function compareVersions(a: SearchVersion, b: SearchVersion): number {
  return (
    versionTier(a) - versionTier(b) ||
    versionScore(b) - versionScore(a) ||
    b.votes - a.votes ||
    a.version - b.version
  );
}

/** Groups result rows by song (artist + title), keeping UG's relevance order for the songs. */
export function groupResults(rows: unknown[]): SearchSong[] {
  const songs = new Map<string, SearchSong>();
  const seen = new Set<string>();
  for (const raw of rows) {
    const r = obj(raw);
    if (!r) continue;
    const v = readVersion(r);
    if (!v || seen.has(v.url)) continue;
    seen.add(v.url);
    const title = str(r.song_name) ?? "Unknown title";
    const artist = str(r.artist_name) ?? "Unknown artist";
    const key = `${norm(artist)}::${norm(title)}`;
    let song = songs.get(key);
    if (!song) {
      song = { key, title, artist, slug: slugify(title, artist), versions: [] };
      songs.set(key, song);
    }
    song.versions.push(v);
  }
  const out = [...songs.values()];
  for (const s of out) s.versions.sort(compareVersions);
  return out;
}

/** Parses a search results page. Throws when the page has no readable js-store. */
export function parseUgSearch(html: string, query: string): SearchResults {
  const store = readStore(html);
  const data = obj(obj(obj(store.store)?.page)?.data);
  if (!data) throw new Error("Ultimate Guitar search page has no page data.");
  const rows = Array.isArray(data.results) ? data.results : [];
  const pagination = obj(data.pagination);
  return {
    query,
    songs: groupResults(rows),
    total: Math.max(0, Math.round(num(data.results_count) ?? rows.length)),
    pages: Math.max(
      rows.length ? 1 : 0,
      Math.round(num(pagination?.total) ?? 0),
    ),
  };
}

export function ugSearchUrl(query: string): string {
  const u = new URL("https://www.ultimate-guitar.com/search.php");
  u.searchParams.set("search_type", "title");
  u.searchParams.set("value", query);
  return u.toString();
}

/** Query text as used for the cache key and the UG request: trimmed, single spaces. */
export function cleanQuery(q: string): string {
  return q.replace(/\s+/g, " ").trim();
}
