// Server-only: search results cached in memory for an hour, per query.
import type { SearchResults } from "./types";

const TTL_MS = 60 * 60 * 1000;
const MAX_ENTRIES = 200;

type Entry = { at: number; data: SearchResults };
// On globalThis so the cache survives dev hot reloads, like the import jobs map.
const g = globalThis as typeof globalThis & {
  __gtSearchCache?: Map<string, Entry>;
};
const cache = (g.__gtSearchCache ??= new Map());

export function getCached(
  key: string,
  now = Date.now(),
): SearchResults | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (now - hit.at >= TTL_MS) {
    cache.delete(key);
    return undefined;
  }
  return hit.data;
}

export function setCached(key: string, data: SearchResults, now = Date.now()) {
  cache.delete(key);
  cache.set(key, { at: now, data });
  // A Map keeps insertion order, so the first key is the oldest.
  while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
}

/** Test hook. */
export function _clearSearchCache() {
  cache.clear();
}
