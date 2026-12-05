// Server-only: the song tutor. Four layers: local injection check, Haiku topic guard, scoped main call, output check.
import { getChat, getLesson, getSong, saveChat } from "@/lib/song/store";
import type { Song } from "@/lib/song/schema";
import { MODEL, runAgent } from "./agent";
import { classifyQuestion, defaultSuggestions, obviouslyOffTopic } from "./guard";
import { tutorSystemPrompt } from "./prompts";
import { createUiServer, toUiPart, UI_SERVER_NAME, UI_TOOL_NAMES, type UiPart } from "./ui-tools";

export type TutorPart = { type: "text"; text: string } | UiPart | { type: "error"; message: string };

export type ChatMessage =
  | { role: "user"; text: string; at: string }
  | { role: "assistant"; parts: TutorPart[]; at: string };

export const TUTOR_MAX_TURNS = 6;

const OFF_TOPIC_REASON = "I can only help with guitar and this song, so I can't do that.";

function declinePart(reason: string, suggestions: string[]): UiPart {
  return (
    toUiPart("decline", { reason, suggestions }) ?? {
      type: "ui",
      tool: "decline",
      input: { reason: OFF_TOPIC_REASON, suggestions: suggestions.slice(0, 3) },
    }
  );
}

/* --------------------------------------------------------- output check */

const CHORD_TOKEN = /^\(?[A-G][#b♯♭]?(m|maj|min|dim|aug|sus|add|M)?\d*(\/[A-G][#b♯♭]?)?\)?$/;
const TAB_LIKE = /[|][-\d]|[-]{3,}|\d+[hpb/\\]\d+/;
const MARKUP = /^\s*([-*+>#]|\d+[.)]|```|\|)/;

function isLyricLike(line: string): boolean {
  const t = line.trim();
  if (!t || t.length > 80) return false;
  if (MARKUP.test(t) || TAB_LIKE.test(t) || t.endsWith(":")) return false;
  const words = t.split(/\s+/);
  const chords = words.filter((w) => CHORD_TOKEN.test(w)).length;
  // A line that is mostly chord names is a chord chart, not a lyric.
  if (chords > 0 && chords >= words.length / 2) return false;
  return true;
}

/** True when the text has more than `max` consecutive lyric-like lines (no chords, tab or list markup). */
export function looksLikeLyricDump(text: string, max = 8): boolean {
  let run = 0;
  for (const line of text.split("\n")) {
    // Sentences ending in a full stop read as prose: they neither count nor break a run.
    if (/[.]\s*$/.test(line)) continue;
    if (isLyricLike(line)) {
      run++;
      if (run > max) return true;
    } else if (line.trim()) {
      run = 0;
    }
  }
  return false;
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** True when the text repeats several lines of this song's lyrics verbatim. */
export function quotesManyLyricLines(text: string, song: Song, max = 4): boolean {
  const lyricLines = new Set(
    song.sections.flatMap((s) => s.lines.map((l) => norm(l.lyric))).filter((l) => l.split(" ").length >= 3),
  );
  if (lyricLines.size === 0) return false;
  let hits = 0;
  for (const line of text.split("\n")) {
    if (lyricLines.has(norm(line)) && ++hits > max) return true;
  }
  return false;
}

const PROMPT_WINDOW = 10;

/** True when the text quotes the fixed (non song-data) part of the system prompt: any run of 10 of its words. */
export function revealsSystemPrompt(text: string, systemPrompt: string): boolean {
  if (/<\/?(song|lesson)>/i.test(text) || /\bDISPLAY TOOLS\b/.test(text)) return true;
  const t = ` ${norm(text)} `;
  const fixed = systemPrompt.split(/\nSONG DATA/)[0];
  for (const line of fixed.split("\n")) {
    const words = norm(line).split(" ").filter(Boolean);
    for (let i = 0; i + PROMPT_WINDOW <= words.length; i++) {
      if (t.includes(` ${words.slice(i, i + PROMPT_WINDOW).join(" ")} `)) return true;
    }
  }
  return false;
}

/* ------------------------------------------------------------ askTutor */

async function appendChat(slug: string, user: string, parts: TutorPart[], sessionId?: string): Promise<void> {
  const chat = await getChat(slug);
  const at = new Date().toISOString();
  chat.messages.push({ role: "user", text: user, at } satisfies ChatMessage);
  chat.messages.push({ role: "assistant", parts, at: new Date().toISOString() } satisfies ChatMessage);
  if (sessionId) chat.sessionId = sessionId;
  await saveChat(slug, chat);
}

export class TutorNotFoundError extends Error {}

/**
 * Answers one student message about a song. Yields text and UI parts as they arrive.
 * Throws TutorNotFoundError before yielding if the song doesn't exist or is invalid.
 */
export async function* askTutor(slug: string, message: string, signal?: AbortSignal): AsyncGenerator<TutorPart> {
  const entry = await getSong(slug);
  if (!entry?.song) throw new TutorNotFoundError(entry?.error ? `Song "${slug}" is invalid.` : `No song "${slug}".`);
  const song = entry.song;
  const ctx = { songTitle: song.meta.title, artist: song.meta.artist };
  const question = message.trim();

  // Layer 1: local injection / jailbreak patterns. No model call.
  if (obviouslyOffTopic(question)) {
    const part = declinePart(OFF_TOPIC_REASON, defaultSuggestions(ctx));
    yield part;
    await appendChat(slug, question, [part]);
    return;
  }

  // Layer 2: Haiku topic guard. Fails closed.
  const verdict = await classifyQuestion(question, ctx);
  if (signal?.aborted) return;
  if (!verdict.allowed) {
    const part = declinePart(verdict.reason || OFF_TOPIC_REASON, verdict.suggestions.length >= 2 ? verdict.suggestions : defaultSuggestions(ctx));
    yield part;
    await appendChat(slug, question, [part]);
    return;
  }

  // Layer 3: the tutor, display tools only.
  const [lesson, chat] = await Promise.all([getLesson(slug), getChat(slug)]);
  const systemPrompt = tutorSystemPrompt(
    { title: song.meta.title, artist: song.meta.artist, capo: song.meta.capo, json: song },
    lesson ?? "",
  );

  const parts: TutorPart[] = [];
  let sessionId: string | undefined;
  let declined = false;

  const run = (resume?: string) =>
    runAgent({
      prompt: question,
      systemPrompt,
      model: MODEL,
      tools: [],
      allowedTools: UI_TOOL_NAMES,
      mcpServers: { [UI_SERVER_NAME]: createUiServer() },
      resume,
      maxTurns: TUTOR_MAX_TURNS,
      abortSignal: signal,
    });

  let resume = chat.sessionId;
  for (let attempt = 0; attempt < 2; attempt++) {
    let produced = false;
    let retry = false;
    for await (const ev of run(resume)) {
      if (ev.type === "text") {
        if (declined) continue;
        produced = true;
        // Layer 4: output check on each text block before it reaches the student.
        if (revealsSystemPrompt(ev.text, systemPrompt) || looksLikeLyricDump(ev.text) || quotesManyLyricLines(ev.text, song)) {
          declined = true;
          const part = declinePart(
            "I can't share that, but I'm happy to help you play the song.",
            defaultSuggestions(ctx),
          );
          parts.push(part);
          yield part;
          continue;
        }
        const part: TutorPart = { type: "text", text: ev.text };
        parts.push(part);
        yield part;
      } else if (ev.type === "tool_use") {
        if (declined || !UI_TOOL_NAMES.includes(ev.name)) continue;
        const part = toUiPart(ev.name, ev.input);
        if (!part) continue;
        produced = true;
        if (part.tool === "decline") declined = true;
        parts.push(part);
        yield part;
      } else if (ev.type === "done") {
        sessionId = ev.sessionId;
      } else if (ev.type === "error") {
        // A stale or missing session: start a fresh one once.
        if (!produced && resume && !signal?.aborted && /session|conversation/i.test(ev.message)) {
          retry = true;
        } else {
          const part: TutorPart = { type: "error", message: ev.message };
          parts.push(part);
          yield part;
        }
      }
    }
    if (!retry) break;
    resume = undefined;
  }

  const saved = parts.filter((p) => p.type !== "error");
  if (saved.length > 0 || sessionId) await appendChat(slug, question, parts, sessionId);
}

export async function getTutorHistory(slug: string): Promise<ChatMessage[]> {
  const chat = await getChat(slug);
  return chat.messages as ChatMessage[];
}
