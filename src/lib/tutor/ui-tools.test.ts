// @vitest-environment node
import { describe, expect, it } from "vitest";
import { toUiPart, UI_TOOL_NAMES } from "./ui-tools";

describe("ui-tools", () => {
  it("exposes mcp__ui__* names", () => {
    expect(UI_TOOL_NAMES).toEqual([
      "mcp__ui__show_chord",
      "mcp__ui__show_tab",
      "mcp__ui__show_fretboard",
      "mcp__ui__show_steps",
      "mcp__ui__show_tempo",
      "mcp__ui__decline",
    ]);
  });

  it("accepts valid input for full and short names", () => {
    const chord = {
      name: "Am",
      frets: [0, 1, 2, 2, 0, null],
      fingers: [0, 1, 3, 2, 0, 0],
      capo: 1,
    };
    expect(toUiPart("mcp__ui__show_chord", chord)).toEqual({
      type: "ui",
      tool: "show_chord",
      input: chord,
    });
    expect(toUiPart("show_tempo", { bpm: 60, reason: "Start slow" })).toEqual({
      type: "ui",
      tool: "show_tempo",
      input: { bpm: 60, reason: "Start slow" },
    });
    expect(
      toUiPart("mcp__ui__show_fretboard", {
        notes: [
          { string: 0, fret: 3 },
          { string: 5, fret: 0 },
        ],
      })?.tool,
    ).toBe("show_fretboard");
    expect(
      toUiPart("mcp__ui__decline", {
        reason: "Off topic",
        suggestions: ["How do I play F?", "What tempo?"],
      })?.tool,
    ).toBe("decline");
    expect(
      toUiPart("mcp__ui__show_tab", {
        title: "Intro",
        rows: ["e|-0-", "B|-1-", "G|-2-", "D|-2-", "A|-0-", "E|---"],
      })?.tool,
    ).toBe("show_tab");
    expect(
      toUiPart("mcp__ui__show_steps", {
        title: "Plan",
        steps: [{ text: "Slow", bpm: 50 }, { text: "Faster" }],
      })?.tool,
    ).toBe("show_steps");
  });

  it("rejects invalid input and unknown tools", () => {
    expect(
      toUiPart("mcp__ui__show_chord", {
        name: "Am",
        frets: [0, 1, 2],
        fingers: [0, 0, 0, 0, 0, 0],
      }),
    ).toBeNull();
    expect(
      toUiPart("mcp__ui__show_tab", { title: "x", rows: ["a", "b"] }),
    ).toBeNull();
    expect(
      toUiPart("mcp__ui__show_fretboard", { notes: [{ string: 6, fret: 1 }] }),
    ).toBeNull();
    expect(
      toUiPart("mcp__ui__show_tempo", { bpm: 60.5, reason: "x" }),
    ).toBeNull();
    expect(
      toUiPart("mcp__ui__decline", { reason: "x", suggestions: ["only one"] }),
    ).toBeNull();
    expect(toUiPart("mcp__ui__show_tab", { title: "x" })).toBeNull(); // neither notes nor rows
    expect(toUiPart("mcp__ui__nope", {})).toBeNull();
    expect(toUiPart("Read", { file_path: "/etc/passwd" })).toBeNull();
  });

  it("accepts show_tab with notes and draws them like the player's tab", async () => {
    const part = toUiPart("mcp__ui__show_tab", {
      title: "Lick",
      length: 24,
      chords: [{ name: "Am", slot: 0 }],
      notes: [
        { slot: 6, string: 0, fret: 3 },
        { slot: 0, string: 0, fret: 12 },
      ],
    });
    expect(part?.tool).toBe("show_tab");
    const { tabLines } = await import("@/components/tutor/parts/TabPart");
    const lines = tabLines(part!.input as Parameters<typeof tabLines>[0]);
    expect(lines[0]).toBe("    Am");
    expect(lines[1]).toBe("e|--123--|");
    expect(lines[6]).toBe("E|-------|");
  });

  it("draws show_tab triplets and bends in the meter it is given", async () => {
    const part = toUiPart("mcp__ui__show_tab", {
      title: "Triplet bend",
      timeSignature: { beats: 6, unit: 8 },
      notes: [
        { slot: 0, string: 2, fret: 7, bend: { amount: 1, release: true } },
        { slot: 4, string: 2, fret: 5 },
        { slot: 8, string: 2, fret: 4 },
        { slot: 72, string: 3, fret: 7 },
      ],
    });
    expect(part?.tool).toBe("show_tab");
    const { tabLines } = await import("@/components/tutor/parts/TabPart");
    const lines = tabLines(part!.input as Parameters<typeof tabLines>[0]);
    expect(lines[2].startsWith("G|--7b(8)r54")).toBe(true);
    expect(lines[2].split("|")).toHaveLength(4); // "G|", bar 1, bar 2 (one eighth), closing
  });
});
