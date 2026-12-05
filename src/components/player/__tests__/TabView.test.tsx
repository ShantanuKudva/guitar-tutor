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

  it("highlights every cell in the active slot's column and nothing else", () => {
    const ev = parsed.events[3];
    const col = tab.start[ev.slot];
    const { container } = render(<TabView parsed={parsed} activeSlot={ev.slot} />);
    const active = [...container.querySelectorAll("[data-active]")];
    expect(active).toHaveLength(7); // chord line + 6 strings, one character wide
    expect(active.every((el) => el.getAttribute("data-col") === String(col))).toBe(true);
    const noteCell = container.querySelector(`[data-string="${ev.notes[0].s}"] [data-col="${col}"]`);
    expect(noteCell).toHaveAttribute("data-active");
    expect(noteCell?.textContent).toBe(String(ev.notes[0].f));
  });

  it("moves the cursor when activeSlot changes and seeks to the clicked slot", () => {
    const onSeek = vi.fn();
    const { container, rerender } = render(<TabView parsed={parsed} activeSlot={parsed.events[0].slot} onSeek={onSeek} />);
    rerender(<TabView parsed={parsed} activeSlot={parsed.events[1].slot} onSeek={onSeek} />);
    expect([...activeCols(container)]).toEqual([String(tab.start[parsed.events[1].slot])]);
    (container.querySelector(`[data-string="2"] [data-col="${tab.start[10]}"]`) as HTMLElement).click();
    expect(onSeek).toHaveBeenCalledWith(10);
  });

  it("also highlights the slide's '/' before the note", () => {
    const { container } = render(<TabView parsed={parsed} activeSlot={30} slide />);
    const col = tab.start[30];
    expect(activeCols(container)).toEqual(new Set([String(col - 1), String(col)]));
    expect(container.querySelector(`[data-string="1"] [data-col="${col - 1}"]`)?.textContent).toBe("/");
  });

  it("covers both characters of a two-digit fret", () => {
    const riff = {
      id: "x",
      name: "x",
      length: 4,
      chords: [{ name: "A", slot: 0 }],
      notes: [
        { slot: 0, string: 0, fret: 12 },
        { slot: 1, string: 0, fret: 3 },
      ],
    };
    const { container } = render(<TabView parsed={parseRiff(riff)} activeSlot={0} />);
    const row = container.querySelector('[data-string="0"]')!;
    expect(row.textContent).toBe("e|--123--|");
    expect(activeCols(container)).toEqual(new Set(["2", "3"]));
  });
});
afterEachCleanup(cleanup);
