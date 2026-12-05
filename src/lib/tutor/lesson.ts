// Server-only: writes lesson.md for a song with a single tool-less agent call.
import type { Song } from "@/lib/song/schema";
import { MODEL, runAgentToEnd } from "./agent";

export const LESSON_SYSTEM_PROMPT = `You are a patient guitar teacher writing a short lesson for one song in the Guitar Tutor app. You get the song's data as JSON. Write the lesson in Markdown and output only the lesson, with no preamble and no closing remarks.

Use exactly these sections, in this order:

## Techniques
A bulleted list of the techniques this song uses (picking pattern, chord shapes, slides, barres, dynamics). One line each, concrete and specific to this song.

## Section by section
One "### <riff or section name>" heading per riff in the song, each with 2-4 sentences or bullets on how to play it, what to watch for, and which chord changes are hard.

## Practice plan
A numbered list of 4-6 steps that build up to playing the whole song. Every step gives a tempo in bpm, starting slow (around half the song's tempo) and ending at the song's full tempo.

RULES
- Fret numbers in the data count from the capo. If the song uses a capo, mention it once near the top of Techniques and give real frets as "fret 3 (tab 2)" when you name a fret.
- Tab rows and chord frets in the data are HIGH e string first.
- Do not quote more than one line of lyrics. Do not draw tab or chord boxes.
- Keep it under 450 words.`;

export function lessonPrompt(song: Song): string {
  return `Write the lesson for "${song.meta.title}" by ${song.meta.artist} (difficulty ${song.meta.difficulty}/5, ${song.meta.bpm} bpm, capo ${song.meta.capo}).

<song>
${JSON.stringify(song)}
</song>`;
}

/** Returns the lesson markdown. Throws with a readable message when the agent fails. */
export async function writeLesson(song: Song, signal?: AbortSignal): Promise<string> {
  const { final, text } = await runAgentToEnd({
    prompt: lessonPrompt(song),
    systemPrompt: LESSON_SYSTEM_PROMPT,
    model: MODEL,
    tools: [],
    allowedTools: [],
    maxTurns: 1,
    persistSession: false,
    abortSignal: signal,
  });
  if (final.type === "error") throw new Error(final.message);
  const md = (final.text || text).trim();
  if (!md) throw new Error("Claude returned an empty lesson.");
  return md + "\n";
}
