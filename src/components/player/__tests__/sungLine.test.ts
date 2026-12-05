import { describe, expect, it } from "vitest";
import type { SyncLine } from "@/lib/music/sync";
import { sungLineAt } from "../sungLine";

// Verse line 1 has a pickup sung 1.2 s before its bar; the intro and the break are instrumental (no `sung`).
const lines: SyncLine[] = [
  { section: 0, line: 0, start: 2 },
  { section: 1, line: 0, start: 10, sung: 8.8 },
  { section: 1, line: 1, start: 14, sung: 14 },
  { section: 2, line: 0, start: 18 },
  { section: 3, line: 0, start: 22, sung: 21.5 },
];

describe("sungLineAt", () => {
  it("is null before any line is sung, so the sheet falls back to the bar-based line", () => {
    expect(sungLineAt(lines, 0)).toBeNull();
    expect(sungLineAt(lines, 8.7)).toBeNull();
    expect(sungLineAt([], 50)).toBeNull();
  });

  it("highlights a line from its sung time, before its bar starts (pickup)", () => {
    expect(sungLineAt(lines, 8.8)).toEqual({ sectionIndex: 1, lineIndex: 0 });
    expect(sungLineAt(lines, 9.5)).toEqual({ sectionIndex: 1, lineIndex: 0 });
    // 50 ms early is close enough
    expect(sungLineAt(lines, 8.76)).toEqual({ sectionIndex: 1, lineIndex: 0 });
  });

  it("takes the latest sung line at or before the record time", () => {
    expect(sungLineAt(lines, 14)).toEqual({ sectionIndex: 1, lineIndex: 1 });
    // instrumental lines have no `sung`: the last sung line stays current through them
    expect(sungLineAt(lines, 19)).toEqual({ sectionIndex: 1, lineIndex: 1 });
    expect(sungLineAt(lines, 21.5)).toEqual({ sectionIndex: 3, lineIndex: 0 });
    // order in the file doesn't matter
    expect(sungLineAt([...lines].reverse(), 15)).toEqual({ sectionIndex: 1, lineIndex: 1 });
  });
});
