import { describe, expect, it } from "vitest";
import { buildTimeline, lineAt, riffForPass } from "./timeline";
import { seedSong } from "./fixtures";

describe("timeline", () => {
  it("walks every event of every pass in order", () => {
    const t = buildTimeline(seedSong);
    expect(t[0]).toEqual({ pass: 0, riffId: "study", eventIndex: 0, slot: 0 });
    const passes = [...new Set(t.map((x) => x.pass))];
    expect(passes).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(t.filter((x) => x.pass === 4).every((x) => x.riffId === "turn")).toBe(true);
    expect(t.at(-1)!.pass).toBe(6);
  });

  it("finds the lyric line for a pass and slot", () => {
    expect(lineAt(seedSong, 0, 60)).toEqual({ sectionIndex: 0, lineIndex: 0 });
    expect(lineAt(seedSong, 1, 191)).toEqual({ sectionIndex: 1, lineIndex: 0 });
    expect(lineAt(seedSong, 1, 192)).toEqual({ sectionIndex: 1, lineIndex: 1 });
    expect(lineAt(seedSong, 6, 240)).toEqual({ sectionIndex: 2, lineIndex: 4 });
    expect(lineAt(seedSong, 4, 96)).toBeNull();
    expect(lineAt(seedSong, 99, 0)).toBeNull();
  });

  it("returns the riff for a pass", () => {
    expect(riffForPass(seedSong, 3)?.id).toBe("lift");
    expect(riffForPass(seedSong, 7)).toBeUndefined();
  });
});
