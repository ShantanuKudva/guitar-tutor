// Server-only: one shape for every API error response, `{ error, code }`.
// `error` is plain text a person can act on; `code` is stable for code to switch on.
// Technical detail never goes in the body. Log it with console.error instead.
import { unstable_rethrow } from "next/navigation";
import { AUTH_MESSAGE, isAuthError } from "@/lib/tutor/agent";

export type ApiErrorCode =
  | "invalid_input"
  | "not_found"
  | "conflict"
  | "song_unreadable"
  | "too_large"
  | "auth_required"
  | "rate_limited"
  | "upstream_failed"
  | "server_error";

export type ApiErrorBody = { error: string; code: ApiErrorCode };

export const SERVER_ERROR_MESSAGE = "Something went wrong on our side. Try again in a moment.";
export const RATE_LIMIT_MESSAGE = "Claude is busy right now. Wait a minute and try again.";
export const TUTOR_UNAVAILABLE_MESSAGE = "The tutor isn't available right now. Try again in a moment.";
export const SONG_NOT_FOUND_MESSAGE = "We couldn't find that song.";
export const TRASH_NOT_FOUND_MESSAGE = "We couldn't find that song in the trash. It may already be back in your library.";
export const SONG_EXISTS_MESSAGE = "A song with the same name is already in your library, so this one can't come back.";
export const SONG_UNREADABLE_MESSAGE = "This song couldn't be opened. Import it again from the same link to fix it.";

export function apiError(status: number, code: ApiErrorCode, error: string): Response {
  return Response.json({ error, code } satisfies ApiErrorBody, { status });
}

const RATE_PATTERN = /rate.?limit|too many requests|\b429\b|overloaded/i;
const NETWORK_PATTERN =
  /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|network|socket hang up|timed? ?out|HTTP \d{3}/i;

export type ClaudeFailure = "auth" | "rate_limited" | "network" | "other";

/** Sorts a raw SDK/CLI/fetch error message into a cause the UI can explain. */
export function classifyFailure(raw: string | undefined | null): ClaudeFailure {
  if (!raw) return "other";
  if (raw === AUTH_MESSAGE || isAuthError(raw)) return "auth";
  if (RATE_PATTERN.test(raw)) return "rate_limited";
  if (NETWORK_PATTERN.test(raw)) return "network";
  return "other";
}

/**
 * Turns a failed Claude call into a response. Auth → 503, rate limit → 429,
 * anything else → 502 with `fallback` as the message.
 */
export function claudeFailureResponse(raw: string, fallback: string): Response {
  switch (classifyFailure(raw)) {
    case "auth":
      return apiError(503, "auth_required", AUTH_MESSAGE);
    case "rate_limited":
      return apiError(429, "rate_limited", RATE_LIMIT_MESSAGE);
    default:
      return apiError(502, "upstream_failed", fallback);
  }
}

/**
 * Wraps a route handler so an unexpected throw becomes a logged 500
 * `{ error, code: "server_error" }` instead of Next's default error page.
 */
export function withApiErrors<A extends unknown[]>(
  name: string,
  handler: (...args: A) => Promise<Response>,
): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    try {
      return await handler(...args);
    } catch (e) {
      // connection() and friends throw on purpose during prerendering; let Next handle those.
      unstable_rethrow(e);
      console.error(`[api] ${name} failed:`, e);
      return apiError(500, "server_error", SERVER_ERROR_MESSAGE);
    }
  };
}
