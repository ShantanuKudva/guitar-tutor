// Client side of the API error contract: every route answers errors with `{ error, code }`.
// These helpers turn any failure (offline, a status code, a body) into one plain sentence.

export const MESSAGES = {
  offline: "You're offline. Check your connection and try again.",
  tooLarge: "That file is too big. Use a PDF, photo, Guitar Pro or MusicXML file under 20 MB.",
  rateLimited: "Claude is busy right now. Wait a minute and try again.",
  signIn: "Claude isn't signed in. Run `claude login` in a terminal, then try again.",
  server: "Something went wrong on our side. Try again in a moment.",
  generic: "That didn't work. Try again in a moment.",
} as const;

/** Status 0 means the request never got a response (offline, DNS, server down). */
export const OFFLINE_STATUS = 0;

type ErrorBody = { error?: unknown; code?: unknown } | null | undefined;

function bodyCode(body: unknown): string | undefined {
  const code = (body as ErrorBody)?.code;
  return typeof code === "string" ? code : undefined;
}

/** The sentence to show for a failed request. */
export function friendlyError(status: number, body?: unknown): string {
  const code = bodyCode(body);
  if (status === OFFLINE_STATUS || code === "offline") return MESSAGES.offline;
  if (status === 413 || code === "too_large") return MESSAGES.tooLarge;
  if (status === 429 || code === "rate_limited") return MESSAGES.rateLimited;
  if (status === 503 || code === "auth_required") return MESSAGES.signIn;
  if (status >= 500) return MESSAGES.server;
  const error = (body as ErrorBody)?.error;
  if (typeof error === "string" && error.trim()) return error;
  return MESSAGES.generic;
}

/** Whether trying the same request again could work. */
export function isRetryable(status: number, code?: string): boolean {
  if (status === 413 || code === "too_large") return false;
  if (status === OFFLINE_STATUS || status === 429 || status >= 500) return true;
  return code === "auth_required";
}

/** A failed request. `message` is already written for people. */
export class HttpError extends Error {
  readonly retryable: boolean;
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
    this.retryable = isRetryable(status, code);
  }
}

export function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export function isAbortError(e: unknown): boolean {
  return e instanceof DOMException && e.name === "AbortError";
}

/** Any thrown value as a sentence for people. */
export function errorMessage(e: unknown): string {
  if (e instanceof HttpError) return e.message;
  if (isOffline() || e instanceof TypeError) return MESSAGES.offline;
  return MESSAGES.generic;
}

/**
 * fetch() that resolves only for a 2xx response. Anything else throws an HttpError
 * with a friendly message. Abort errors pass through untouched.
 */
export async function fetchOk(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (isOffline()) throw new HttpError(OFFLINE_STATUS, "offline", MESSAGES.offline);
  let res: Response;
  try {
    res = await fetch(input, init);
  } catch (e) {
    if (isAbortError(e)) throw e;
    console.error("[http] request failed:", e);
    throw new HttpError(OFFLINE_STATUS, "offline", MESSAGES.offline);
  }
  if (res.ok) return res;
  const body = await res.json().catch(() => null);
  if (res.status >= 500) console.error(`[http] ${res.status} from ${String(input)}`, body);
  throw new HttpError(res.status, bodyCode(body), friendlyError(res.status, body));
}

/** fetchOk() plus JSON parsing. A 204 resolves to undefined. */
export async function fetchJson<T>(input: RequestInfo | URL, init?: RequestInit): Promise<T> {
  const res = await fetchOk(input, init);
  if (res.status === 204) return undefined as T;
  try {
    return (await res.json()) as T;
  } catch (e) {
    console.error("[http] response was not JSON:", e);
    throw new HttpError(res.status, "server_error", MESSAGES.server);
  }
}
