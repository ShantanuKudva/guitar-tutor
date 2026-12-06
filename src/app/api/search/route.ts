import { connection } from "next/server";
import { apiError, withApiErrors } from "@/lib/api/errors";
import {
  cleanQuery,
  parseUgSearch,
  ugSearchUrl,
  type SearchResults,
} from "@/lib/search/ug-search";
import { getCached, setCached } from "@/lib/search/cache";
import { BROWSER_USER_AGENT } from "@/lib/tutor/ug";

// With cacheComponents on, `dynamic` exports are rejected; connection() marks this handler
// request-time. Results are cached in memory instead (src/lib/search/cache.ts, one hour per query).

const MIN_QUERY = 2;
const MAX_QUERY = 100;
const TIMEOUT_MS = 10_000;

const UNREACHABLE_MESSAGE =
  "Couldn't reach Ultimate Guitar. Try again in a moment, or import a file instead.";
const CHANGED_MESSAGE =
  "Ultimate Guitar's search didn't give results we could read. Try again later, or import a link or file instead.";

/** Searches Ultimate Guitar by title: GET /api/search?q= → SearchResults. */
export const GET = withApiErrors(
  "GET /api/search",
  async (request: Request) => {
    await connection();
    const q = cleanQuery(new URL(request.url).searchParams.get("q") ?? "");
    if (q.length < MIN_QUERY)
      return apiError(
        400,
        "invalid_input",
        "Type at least two letters of a song title.",
      );
    if (q.length > MAX_QUERY)
      return apiError(
        400,
        "invalid_input",
        "That search is too long. Use the song title.",
      );

    const key = q.toLowerCase();
    const hit = getCached(key);
    if (hit) return Response.json(hit);

    let html: string;
    try {
      const res = await fetch(ugSearchUrl(q), {
        redirect: "follow",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          "User-Agent": BROWSER_USER_AGENT,
          Accept:
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
        },
      });
      // UG may answer "nothing found" with a 404 page that still carries the js-store.
      if (!res.ok && res.status !== 404) {
        console.error(
          `[api] GET /api/search: Ultimate Guitar returned HTTP ${res.status}`,
        );
        return apiError(502, "upstream_failed", UNREACHABLE_MESSAGE);
      }
      html = await res.text();
    } catch (e) {
      console.error("[api] GET /api/search: Ultimate Guitar unreachable:", e);
      return apiError(502, "upstream_failed", UNREACHABLE_MESSAGE);
    }

    let data: SearchResults;
    try {
      data = parseUgSearch(html, q);
    } catch (e) {
      console.error(
        "[api] GET /api/search: couldn't parse the results page:",
        e,
      );
      return apiError(502, "upstream_failed", CHANGED_MESSAGE);
    }
    setCached(key, data);
    return Response.json(data);
  },
);
