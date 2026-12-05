import { cleanup, render } from "@testing-library/react";
import { afterEach as afterEachCleanup, describe, expect, it, vi } from "vitest";
import { parseRiff } from "@/lib/music/tab";
import { TabView } from "../TabView";
import { seed } from "./helpers";

describe("TabView", () => {
  const parsed = parseRiff(seed.riffs[0]);

  it("highlights every cell in the active column and nothing else", () => {
    const col = parsed.events[3].col;
    const { container } = render(<TabView parsed={parsed} activeCol={col} />);
    const active = [...container.querySelectorAll("[data-active]")];
    expect(active).toHaveLength(7); // chord line + 6 strings
    expect(active.every((el) => el.getAttribute("data-col") === String(col))).toBe(true);
    const noteCell = container.querySelector(`[data-string="${parsed.events[3].notes[0].s}"] [data-col="${col}"]`);
    expect(noteCell).toHaveAttribute("data-active");
  });

  it("moves the cursor when activeCol changes and seeks on click", () => {
    const onSeek = vi.fn();
    const { container, rerender } = render(<TabView parsed={parsed} activeCol={parsed.events[0].col} onSeek={onSeek} />);
    rerender(<TabView parsed={parsed} activeCol={parsed.events[1].col} onSeek={onSeek} />);
    const cols = new Set([...container.querySelectorAll("[data-active]")].map((el) => el.getAttribute("data-col")));
    expect([...cols]).toEqual([String(parsed.events[1].col)]);
    (container.querySelector('[data-string="2"] [data-col="12"]') as HTMLElement).click();
    expect(onSeek).toHaveBeenCalledWith(12);
  });

  it("also highlights the slide's '/' column", () => {
    const { container } = render(<TabView parsed={parsed} activeCol={32} slide />);
    const cols = new Set([...container.querySelectorAll("[data-active]")].map((el) => el.getAttribute("data-col")));
    expect(cols).toEqual(new Set(["31", "32"]));
  });
});
afterEachCleanup(cleanup);
