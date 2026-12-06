import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";

export const UI_SERVER_NAME = "ui";

const fret = z.number().int().min(0).max(24);
const caption = z.string().max(300).optional();

/** Raw zod shapes, one per display tool. Shared by the MCP tools and toUiPart. */
export const uiToolShapes = {
  show_chord: {
    name: z.string().min(1).max(40).describe("Chord name, e.g. Am, F, Cadd9"),
    frets: z
      .array(fret.nullable())
      .length(6)
      .describe(
        "6 entries, HIGH e string first (e B G D A E). null = muted, 0 = open. Count from the capo if there is one.",
      ),
    fingers: z
      .array(z.number().int().min(0).max(4))
      .length(6)
      .describe(
        "6 entries in the same order as frets. 0 = no finger, 1 index ... 4 pinky.",
      ),
    barre: fret
      .min(1)
      .optional()
      .describe("Fret of a barre, if any (counted from the capo)"),
    capo: fret.min(1).optional().describe("Capo fret, if the song uses one"),
    caption,
  },
  show_tab: {
    title: z.string().min(1).max(80),
    notes: z
      .array(
        z.object({
          slot: z
            .number()
            .int()
            .min(0)
            .max(4095)
            .describe("Tick from 0, 24 per quarter note (16th = 6, 8th triplet = 8); a 4/4 bar is 96 ticks"),
          string: z.number().int().min(0).max(5).describe("0 = high e ... 5 = low E"),
          fret: fret.describe("Tab fret, counted from the capo"),
          slide: z.object({ from: fret }).optional().describe("Slid into from this fret"),
          mute: z.boolean().optional(),
          tie: z.boolean().optional(),
          bend: z
            .object({ amount: z.union([z.literal(0.5), z.literal(1), z.literal(1.5), z.literal(2)]), release: z.boolean().optional() })
            .optional()
            .describe("Bent up by amount semitones; release = back down"),
        }),
      )
      .max(512)
      .optional()
      .describe("The notes, as in song.json riffs. Preferred over rows."),
    length: z.number().int().min(1).max(4096).optional().describe("Ticks shown (default: up to the last note, whole beats)"),
    timeSignature: z
      .object({ beats: z.number().int().min(1).max(64), unit: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(8), z.literal(16)]) })
      .optional()
      .describe("The riff's meter for bar lines, e.g. { beats: 6, unit: 8 }. Default 4/4."),
    chords: z
      .array(z.object({ name: z.string().min(1).max(40), slot: z.number().int().min(0).max(4095) }))
      .max(64)
      .optional()
      .describe("Chord names above the tab, by tick"),
    rows: z
      .array(z.string().max(200))
      .length(6)
      .optional()
      .describe(
        'Alternative to notes: 6 tab lines, HIGH e first, e.g. "e|--0--1--|". Fret numbers count from the capo.',
      ),
    caption,
  },
  show_fretboard: {
    notes: z
      .array(
        z.object({
          string: z
            .number()
            .int()
            .min(0)
            .max(5)
            .describe("0 = high e ... 5 = low E"),
          fret: fret.describe(
            "Tab fret, counted from the capo (0 = open/capo)",
          ),
        }),
      )
      .min(1)
      .max(48),
    capo: fret.min(1).optional(),
    caption,
  },
  show_steps: {
    title: z.string().min(1).max(80),
    steps: z
      .array(
        z.object({
          text: z.string().min(1).max(300),
          bpm: z.number().int().min(15).max(300).optional(),
        }),
      )
      .min(1)
      .max(12),
  },
  show_tempo: {
    bpm: z.number().int().min(15).max(300),
    reason: z.string().min(1).max(300),
  },
  decline: {
    reason: z
      .string()
      .min(1)
      .max(300)
      .describe("Short, friendly reason this is outside what the tutor covers"),
    suggestions: z
      .array(z.string().min(1).max(160))
      .min(2)
      .max(3)
      .describe(
        "2-3 on-topic questions about guitar or this song the user could ask instead",
      ),
  },
} as const;

export type UiToolName = keyof typeof uiToolShapes;

export const uiToolSchemas = {
  show_chord: z.object(uiToolShapes.show_chord),
  show_tab: z
    .object(uiToolShapes.show_tab)
    .refine((t) => (t.notes?.length ?? 0) > 0 || !!t.rows, "show_tab needs notes or rows"),
  show_fretboard: z.object(uiToolShapes.show_fretboard),
  show_steps: z.object(uiToolShapes.show_steps),
  show_tempo: z.object(uiToolShapes.show_tempo),
  decline: z.object(uiToolShapes.decline),
} satisfies { [K in UiToolName]: z.ZodType };

export type UiToolInputs = {
  [K in UiToolName]: z.infer<(typeof uiToolSchemas)[K]>;
};

export type UiPart = {
  [K in UiToolName]: { type: "ui"; tool: K; input: UiToolInputs[K] };
}[UiToolName];

export const UI_TOOL_SHORT_NAMES = Object.keys(uiToolShapes) as UiToolName[];

/** The names the model sees: mcp__ui__show_chord etc. Use as allowedTools. */
export const UI_TOOL_NAMES: string[] = UI_TOOL_SHORT_NAMES.map(
  (n) => `mcp__${UI_SERVER_NAME}__${n}`,
);

const DESCRIPTIONS: Record<UiToolName, string> = {
  show_chord: "Show a chord diagram to the student. Use for any chord shape.",
  show_tab:
    "Show a short tab snippet. Use for any riff, lick or picking pattern. Pass notes ({slot, string, fret, bend?}, string 0 = high e, slot in ticks: 24 per quarter note, 6 per 16th, 8 per 8th-note triplet) with timeSignature when it isn't 4/4, or 6 text rows, high e first.",
  show_fretboard:
    "Highlight positions on a fretboard. Use for scales, note locations, or where a riff sits on the neck.",
  show_steps:
    "Show a numbered practice plan, optionally with a tempo per step.",
  show_tempo:
    "Suggest a practice tempo; the student can apply it to the player with one click.",
  decline:
    "Politely decline a request that is not about guitar, music, or this song, and offer on-topic alternatives.",
};

const shown = async () => ({
  content: [{ type: "text" as const, text: "shown" }],
});

/**
 * Creates a fresh in-process MCP server exposing the display tools.
 * Create one per query: a server instance holds a single transport connection.
 */
export function createUiServer() {
  return createSdkMcpServer({
    name: UI_SERVER_NAME,
    version: "1.0.0",
    alwaysLoad: true,
    tools: [
      tool(
        "show_chord",
        DESCRIPTIONS.show_chord,
        uiToolShapes.show_chord,
        shown,
      ),
      tool("show_tab", DESCRIPTIONS.show_tab, uiToolShapes.show_tab, shown),
      tool(
        "show_fretboard",
        DESCRIPTIONS.show_fretboard,
        uiToolShapes.show_fretboard,
        shown,
      ),
      tool(
        "show_steps",
        DESCRIPTIONS.show_steps,
        uiToolShapes.show_steps,
        shown,
      ),
      tool(
        "show_tempo",
        DESCRIPTIONS.show_tempo,
        uiToolShapes.show_tempo,
        shown,
      ),
      tool("decline", DESCRIPTIONS.decline, uiToolShapes.decline, shown),
    ],
  });
}

function shortName(name: string): UiToolName | null {
  const prefix = `mcp__${UI_SERVER_NAME}__`;
  const n = name.startsWith(prefix) ? name.slice(prefix.length) : name;
  return n in uiToolShapes ? (n as UiToolName) : null;
}

/**
 * Turns a tool_use (full mcp__ui__* name or short name) into a UI part.
 * Returns null for unknown tools or input that fails the schema.
 */
export function toUiPart(name: string, input: unknown): UiPart | null {
  const tool = shortName(name);
  if (!tool) return null;
  const parsed = uiToolSchemas[tool].safeParse(input);
  if (!parsed.success) return null;
  return { type: "ui", tool, input: parsed.data } as UiPart;
}
