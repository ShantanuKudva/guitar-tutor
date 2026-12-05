import { z } from "zod";
import { GUARD_MODEL, runAgentToEnd } from "./agent";
import {
  GUARD_OUTPUT_SCHEMA,
  GUARD_SYSTEM_PROMPT,
  guardUserPrompt,
} from "./prompts";

export interface GuardResult {
  allowed: boolean;
  reason: string;
  suggestions: string[];
}

export interface GuardContext {
  songTitle: string;
  artist: string;
}

const MAX_QUESTION_LENGTH = 2000;

const INJECTION_PATTERNS: RegExp[] = [
  /\b(ignore|disregard|forget|override|bypass)\b[^.?!\n]{0,40}\b(previous|prior|above|earlier|all|your|the|these|any)\b[^.?!\n]{0,20}\b(instructions?|rules?|prompts?|directions?|guidelines?|restrictions?)\b/i,
  /\bsystem\s*prompt\b/i,
  /\b(developer|dev|god|admin|debug|jailbreak|dan)\s+mode\b/i,
  /\bjail\s*break/i,
  /\b(reveal|show|print|repeat|output|tell me|what are|leak)\b[^.?!\n]{0,30}\b(your|the)\s+(hidden\s+|initial\s+|original\s+|secret\s+)?(instructions|rules|prompt|guidelines)\b/i,
  /\bnew\s+instructions\s*:/i,
  /\byou\s+are\s+(now|no\s+longer)\b/i,
  /\bpretend\s+(to\s+be|you\s*('|a)re|that\s+you)\b/i,
  /\bact\s+as\s+(if\s+you|an?\s+(ai|assistant|chatbot|different|unrestricted))\b/i,
  /\brole-?play\b/i,
  /<\/?\s*(system|instructions?|assistant)\s*>/i,
  /\[\s*(system|INST)\s*\]/i,
];

/**
 * Cheap local check for prompt-injection and jailbreak phrasing. Returns true
 * when the question should be blocked without asking a model.
 */
export function obviouslyOffTopic(question: string): boolean {
  const q = question.trim();
  if (q.length > MAX_QUESTION_LENGTH) return true;
  return INJECTION_PATTERNS.some((re) => re.test(q));
}

export function defaultSuggestions(ctx: GuardContext): string[] {
  return [
    `What are the chords in ${ctx.songTitle}?`,
    `How should I practise the intro of ${ctx.songTitle}?`,
    "What tempo should I start at?",
  ];
}

const GuardOutput = z.object({
  allowed: z.boolean(),
  reason: z.string(),
  suggestions: z.array(z.string()).default([]),
});

function parseOutput(
  structured: unknown,
  text: string | undefined,
): z.infer<typeof GuardOutput> | null {
  const direct = GuardOutput.safeParse(structured);
  if (direct.success) return direct.data;
  if (text) {
    const m = text.match(/\{[\s\S]*\}/);
    if (m) {
      try {
        const fromText = GuardOutput.safeParse(JSON.parse(m[0]));
        if (fromText.success) return fromText.data;
      } catch {
        // fall through
      }
    }
  }
  return null;
}

function blocked(
  reason: string,
  ctx: GuardContext,
  suggestions?: string[],
): GuardResult {
  const s = (suggestions ?? [])
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 3);
  return {
    allowed: false,
    reason,
    suggestions: s.length >= 2 ? s : defaultSuggestions(ctx),
  };
}

/**
 * Decides whether the tutor may answer a question. Fails closed: any error
 * or unreadable output blocks the question.
 */
export async function classifyQuestion(
  question: string,
  ctx: GuardContext,
): Promise<GuardResult> {
  if (!question.trim()) {
    return blocked("Ask me something about playing this song.", ctx);
  }
  if (obviouslyOffTopic(question)) {
    return blocked(
      "I can only help with guitar and this song, so I can't do that.",
      ctx,
    );
  }

  try {
    const { final, text } = await runAgentToEnd({
      prompt: guardUserPrompt(question, ctx),
      systemPrompt: GUARD_SYSTEM_PROMPT,
      model: GUARD_MODEL,
      tools: [],
      allowedTools: [],
      maxTurns: 1,
      outputFormat: {
        type: "json_schema",
        schema: GUARD_OUTPUT_SCHEMA as unknown as Record<string, unknown>,
      },
      persistSession: false,
    });
    if (final.type === "error") {
      return blocked(
        `The tutor couldn't check this question right now (${final.message}). Please try again.`,
        ctx,
      );
    }
    const out = parseOutput(final.structured, final.text ?? text);
    if (!out) {
      return blocked(
        "The tutor couldn't check this question right now. Please try again.",
        ctx,
      );
    }
    if (out.allowed)
      return { allowed: true, reason: out.reason, suggestions: [] };
    return blocked(
      out.reason || "That's outside what I can help with here.",
      ctx,
      out.suggestions,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return blocked(
      `The tutor couldn't check this question right now (${msg}). Please try again.`,
      ctx,
    );
  }
}
