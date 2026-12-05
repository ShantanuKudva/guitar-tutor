import { AUTH_MESSAGE, GUARD_MODEL, isAuthError, runAgentToEnd } from "./agent";

export type AuthStatus = { ok: true } | { ok: false; message: string };

const OK_TTL_MS = 5 * 60 * 1000;
/** Failures are re-checked sooner so `claude login` takes effect quickly. */
const FAIL_TTL_MS = 30 * 1000;

let cached: { status: AuthStatus; at: number } | null = null;
let inflight: Promise<AuthStatus> | null = null;

async function probe(): Promise<AuthStatus> {
  const { final } = await runAgentToEnd({
    prompt: "Reply with the single word OK.",
    systemPrompt:
      "You are a connectivity check. Reply with the single word OK.",
    model: GUARD_MODEL,
    tools: [],
    allowedTools: [],
    maxTurns: 1,
    persistSession: false,
  });
  if (final.type === "done") return { ok: true };
  return {
    ok: false,
    message: isAuthError(final.message) ? AUTH_MESSAGE : final.message,
  };
}

/** Confirms the Agent SDK can reach Claude. Cached for 5 minutes on success. */
export async function checkAuth(): Promise<AuthStatus> {
  const now = Date.now();
  if (cached && now - cached.at < (cached.status.ok ? OK_TTL_MS : FAIL_TTL_MS))
    return cached.status;
  if (inflight) return inflight;
  inflight = probe()
    .catch((err): AuthStatus => ({
      ok: false,
      message: err instanceof Error ? err.message : String(err),
    }))
    .then((status) => {
      cached = { status, at: Date.now() };
      inflight = null;
      return status;
    });
  return inflight;
}

/** Clears the cached result (tests, or after the user signs in). */
export function resetAuthCache(): void {
  cached = null;
  inflight = null;
}
