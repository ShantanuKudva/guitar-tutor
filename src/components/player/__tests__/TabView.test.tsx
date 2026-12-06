import { cleanup, render } from "@testing-library/react";
import { afterEach as afterEachCleanup, describe, expect, it, vi } from "vitest";
import { parseRiff } from "@/lib/music/tab";
import { renderTab } from "@/lib/music/render";
import { TabView } from "../TabView";
import { seed } from "./helpers";

describe("TabView", () => {
  const parsed = parseRiff(seed.riffs[0]);
  const tab = renderTab(parsed.riff);
  const activeCols = (c: HTMLElement) => new Set([...c.querySelectorAll("[data-active]")].map((el) => el.getAttribute("data-col")));
  const colOf = (tick: number) => tab.start[tab.columnOf(tick)];

  it("highlights every cell in the active tick's column and nothing else", () => {
    const ev = parsed.events[3];
    const col = colOf(ev.slot);
    const { container } = render(<TabView parsed={parsed} activeSlot={ev.slot} />);
    const active = [...container.querySelectorAll("[data-active]")];
    expect(active).toHaveLength(7); // chord line + 6 strings, one character wide
    expect(active.every((el) => el.getAttribute("data-col") === String(col))).toBe(true);
    const noteCell = container.querySelector(`[data-string="${ev.notes[0].s}"] [data-col="${col}"]`);
    expect(noteCell).toHaveAttribute("data-active");
    expect(noteCell?.textContent).toBe(String(ev.notes[0].f));
  });

  it("moves the cursor when activeSlot changes and seeks to the clicked tick", () => {
    const onSeek = vi.fn();
    const { container, rerender } = render(<TabView parsed={parsed} activeSlot={parsed.events[0].slot} onSeek={onSeek} />);
    rerender(<TabView parsed={parsed} activeSlot={parsed.events[1].slot} onSeek={onSeek} />);
    expect([...activeCols(container)]).toEqual([String(colOf(parsed.events[1].slot))]);
    (container.querySelector(`[data-string="2"] [data-col="${colOf(60)}"]`) as HTMLElement).click();
    expect(onSeek).toHaveBeenCalledWith(60);
  });

  it("also highlights the slide's '/' before the note", () => {
    const { container } = render(<TabView parsed={parsed} activeSlot={180} slide />);
    const col = colOf(180);
    expect(activeCols(container)).toEqual(new Set([String(col - 1), String(col)]));
    expect(container.querySelector(`[data-string="1"] [data-col="${col - 1}"]`)?.textContent).toBe("/");
  });

  it("covers both characters of a two-digit fret", () => {
    const riff = {
      id: "x",
      name: "x",
      length: 24,
      chords: [{ name: "A", slot: 0 }],
      notes: [
        { slot: 0, string: 0, fret: 12 },
        { slot: 6, string: 0, fret: 3 },
      ],
    };
    const { container } = render(<TabView parsed={parseRiff(riff)} activeSlot={0} />);
    const row = container.querySelector('[data-string="0"]')!;
    expect(row.textContent).toBe("e|--123--|");
    expect(activeCols(container)).toEqual(new Set(["2", "3"]));
  });

  it("draws a triplet riff in 6/8 with bar lines and bends, and puts the cursor on a triplet", () => {
    const riff = {
      id: "t",
      name: "t",
      length: 144,
      timeSignature: { beats: 6, unit: 8 } as const,
      chords: [{ name: "Em", slot: 0 }],
      notes: [
        { slot: 0, string: 2, fret: 7, bend: { amount: 2 as const } },
        { slot: 4, string: 1, fret: 5 }, // a 16th-note triplet inside the first eighth
        { slot: 8, string: 1, fret: 7 },
        { slot: 72, string: 2, fret: 7, bend: { amount: 1 as const, release: true } },
      ],
    };
    const p = parseRiff(riff);
    const { container } = render(<TabView parsed={p} activeSlot={8} />);
    const g = container.querySelector('[data-string="2"]')!.textContent!;
    expect(g.startsWith("G|--7b(9)")).toBe(true);
    expect(g).toContain("|7b(8)r");
    const b = container.querySelector('[data-string="1"]')!.textContent!;
    expect(b.startsWith("B|-------57")).toBe(true); // lead-in, then the 5-wide bend column
    const on = [...container.querySelectorAll('[data-string="1"] [data-active]')].map((el) => el.textContent);
    expect(on).toEqual(["7"]);
  });
});
afterEachCleanup(cleanup);
