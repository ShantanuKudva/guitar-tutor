import {
  query,
  type McpServerConfig,
  type Options,
  type OutputFormat,
  type SDKMessage,
} from "@anthropic-ai/claude-agent-sdk";

export const MODEL = "claude-opus-5-5";
export const GUARD_MODEL = "claude-haiku-5-5";

export const AUTH_MESSAGE =
  "Claude isn't signed in. Run `claude login` in a terminal, then try again.";

export type AgentEvent =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; toolUseId: string; isError: boolean; text: string }
  | { type: "done"; sessionId: string; structured?: unknown; text?: string }
  | { type: "error"; message: string };

export interface RunAgentOptions {
  prompt: string;
  systemPrompt: string;
  model: string;
  /** Built-in tools available to the model. [] disables all of them. */
  tools: string[];
  /** Tools that run without a permission prompt. Anything else is denied (permissionMode "dontAsk"). */
  allowedTools: string[];
  mcpServers?: Record<string, McpServerConfig>;
  resume?: string;
  cwd?: string;
  maxTurns?: number;
  outputFormat?: OutputFormat;
  abortSignal?: AbortSignal;
  /** Defaults to true. Set false for one-off calls (guard, auth) that never resume. */
  persistSession?: boolean;
}

const AUTH_PATTERN =
  /authentication_failed|not logged in|not signed in|invalid api key|invalid x-api-key|please run \/login|run `?claude login|oauth token|unauthori[sz]ed|\b401\b|credential/i;

/** True when an error string looks like the SDK could not authenticate. */
export function isAuthError(message: string | undefined | null): boolean {
  return !!message && AUTH_PATTERN.test(message);
}

/** Turns an SDK/CLI error string into something fit for the UI. */
export function friendlyError(message: string): string {
  return isAuthError(message) ? AUTH_MESSAGE : message;
}

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  return typeof err === "string" ? err : JSON.stringify(err);
}

function blockText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((b) =>
      b && typeof b === "object" && (b as { type?: string }).type === "text"
        ? String((b as { text?: unknown }).text ?? "")
        : "",
    )
    .join("");
}

/** Maps one SDK message to zero or more AgentEvents. Exported for tests. */
export function mapMessage(msg: SDKMessage): AgentEvent[] {
  switch (msg.type) {
    case "assistant": {
      // Subagent output (parent_tool_use_id set) is not part of the visible reply.
      if (msg.parent_tool_use_id) return [];
      if (
        msg.error === "authentication_failed" ||
        msg.error === "oauth_org_not_allowed"
      ) {
        return [{ type: "error", message: AUTH_MESSAGE }];
      }
      const out: AgentEvent[] = [];
      for (const block of msg.message.content) {
        if (block.type === "text") {
          if (block.text) out.push({ type: "text", text: block.text });
        } else if (block.type === "tool_use") {
          out.push({
            type: "tool_use",
            id: block.id,
            name: block.name,
            input: block.input,
          });
        }
      }
      return out;
    }
    case "user": {
      if (msg.parent_tool_use_id) return [];
      const content = msg.message.content;
      if (!Array.isArray(content)) return [];
      const out: AgentEvent[] = [];
      for (const block of content) {
        if (block.type === "tool_result") {
          out.push({
            type: "tool_result",
            toolUseId: block.tool_use_id,
            isError: block.is_error === true,
            text: blockText(block.content),
          });
        }
      }
      return out;
    }
    case "auth_status": {
      return msg.error ? [{ type: "error", message: AUTH_MESSAGE }] : [];
    }
    case "result": {
      if (msg.subtype === "success") {
        if (msg.is_error) {
          return [
            {
              type: "error",
              message: friendlyError(msg.result || "Claude returned an error."),
            },
          ];
        }
        return [
          {
            type: "done",
            sessionId: msg.session_id,
            structured: msg.structured_output,
            text: msg.result,
          },
        ];
      }
      const detail = msg.errors?.filter(Boolean).join("; ");
      const reason: Record<typeof msg.subtype, string> = {
        error_max_turns: "The agent ran out of turns before finishing.",
        error_during_execution: "The agent hit an error while running.",
        error_max_budget_usd: "The agent hit its budget limit.",
        error_max_structured_output_retries:
          "The agent couldn't produce valid structured output.",
      };
      const message = detail
        ? `${reason[msg.subtype]} ${detail}`
        : reason[msg.subtype];
      return [{ type: "error", message: friendlyError(message) }];
    }
    default:
      return [];
  }
}

/**
 * Runs one Agent SDK query and yields simplified events. Always ends with
 * exactly one "done" or "error" event. Never throws.
 */
export async function* runAgent(
  opts: RunAgentOptions,
): AsyncGenerator<AgentEvent> {
  const abortController = new AbortController();
  const onAbort = () => abortController.abort();
  if (opts.abortSignal) {
    if (opts.abortSignal.aborted) abortController.abort();
    else opts.abortSignal.addEventListener("abort", onAbort, { once: true });
  }

  const options: Options = {
    systemPrompt: opts.systemPrompt,
    model: opts.model,
    tools: opts.tools,
    allowedTools: opts.allowedTools,
    settingSources: [],
    permissionMode: "dontAsk",
    abortController,
    persistSession: opts.persistSession ?? true,
  };
  if (opts.mcpServers) options.mcpServers = opts.mcpServers;
  if (opts.resume) options.resume = opts.resume;
  if (opts.cwd) options.cwd = opts.cwd;
  if (opts.maxTurns !== undefined) options.maxTurns = opts.maxTurns;
  if (opts.outputFormat) options.outputFormat = opts.outputFormat;

  let finished = false;
  let q: ReturnType<typeof query> | undefined;
  try {
    q = query({ prompt: opts.prompt, options });
    for await (const msg of q) {
      for (const ev of mapMessage(msg)) {
        yield ev;
        if (ev.type === "done" || ev.type === "error") {
          finished = true;
          break;
        }
      }
      if (finished) break;
    }
    if (!finished) {
      finished = true;
      yield {
        type: "error",
        message: abortController.signal.aborted
          ? "Stopped."
          : "The agent stopped without a result.",
      };
    }
  } catch (err) {
    if (!finished) {
      finished = true;
      yield {
        type: "error",
        message: abortController.signal.aborted
          ? "Stopped."
          : friendlyError(errorText(err)),
      };
    }
  } finally {
    opts.abortSignal?.removeEventListener("abort", onAbort);
    // Make sure the CLI subprocess is gone even if we stopped early.
    try {
      q?.close();
    } catch {
      // already closed
    }
  }
}

/** Runs an agent to completion and returns its final event plus collected text. */
export async function runAgentToEnd(opts: RunAgentOptions): Promise<{
  final: Extract<AgentEvent, { type: "done" | "error" }>;
  text: string;
}> {
  let text = "";
  for await (const ev of runAgent(opts)) {
    if (ev.type === "text") text += ev.text;
    if (ev.type === "done" || ev.type === "error") return { final: ev, text };
  }
  return {
    final: { type: "error", message: "The agent stopped without a result." },
    text,
  };
}
