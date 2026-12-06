import { cleanup, render } from "@testing-library/react";
import { afterEach as afterEachCleanup, describe, expect, it, vi } from "vitest";
import type { TabNote } from "@/lib/music/tab";

vi.mock("react-guitar", () => ({
  default: (props: { strings: number[]; frets: { from: number; amount: number }; renderFinger: (s: number, f: number) => React.ReactNode }) => (
    <div data-testid="guitar" data-strings={props.strings.join(",")} data-from={props.frets.from} data-amount={props.frets.amount}>
      {props.strings.map((f, s) => (f >= 0 ? <span key={s} data-finger={s}>{props.renderFinger(s, f)}</span> : null))}
    </div>
  ),
}));

import { bendText, computeFingering, computeStrings, Fretboard, guitarFrets } from "../Fretboard";
import { seed } from "./helpers";

const note = (s: number, f: number, slide = false): TabNote => ({ s, f, slide });

describe("Fretboard", () => {
  it("shifts tab frets by the capo: tab 0 on the A string with capo 1 is real fret 1", () => {
    const strings = computeStrings(null, [note(4, 0)], 1);
    expect(strings[4]).toBe(1);
    expect(strings.filter((f) => f >= 0)).toHaveLength(1);
  });

  it("shows the chord shape as a ghost with the played note on top", () => {
    const { strings, roles } = computeFingering(seed.chords.Am, [note(2, 2)], 1);
    expect(strings).toEqual([1, 2, 3, 3, 1, -1]);
    expect(roles).toEqual(["ghost", "ghost", "played", "ghost", "ghost", null]);
  });

  it("starts the board on the capo fret at the nut, and follows the window up the neck", () => {
    expect(guitarFrets({ start: 1, frets: 6 }, 1)).toEqual({ from: 1, amount: 5 });
    expect(guitarFrets({ start: 1, frets: 5 }, 0)).toEqual({ from: 0, amount: 5 });
    expect(guitarFrets({ start: 6, frets: 6 }, 1)).toEqual({ from: 6, amount: 5 });
  });

  it("renders react-guitar with real frets, the capo graphic and sounding note names", () => {
    const { getByTestId, queryByTestId, rerender } = render(
      <Fretboard capo={1} window={{ start: 1, frets: 6 }} notes={[note(4, 0)]} shape={seed.chords.Am} />,
    );
    const g = getByTestId("guitar");
    expect(g.dataset.from).toBe("1");
    expect(g.dataset.strings).toBe("1,2,3,3,1,-1");
    expect(queryByTestId("capo")).toHaveTextContent("capo 1");
    // open A with capo 1 sounds A♯
    expect(g.querySelector('[data-finger="4"] [data-role="played"]')?.textContent).toBe("A♯");

    rerender(<Fretboard capo={1} window={{ start: 6, frets: 6 }} notes={[note(1, 5)]} shape={seed.chords.Am} flats />);
    expect(getByTestId("guitar").dataset.from).toBe("6");
    expect(queryByTestId("capo")).toBeNull();
  });

  it("labels a bent note with its bend, and a released bend with a down arrow", () => {
    expect(bendText({ amount: 2 })).toBe("↑full");
    expect(bendText({ amount: 1, release: true })).toBe("↑½↓");
    expect(bendText({ amount: 0.5 })).toBe("↑¼");
    const bent: TabNote = { s: 2, f: 7, slide: false, bend: { amount: 2, release: true } };
    const { getByTestId, getAllByTestId } = render(<Fretboard capo={0} window={{ start: 4, frets: 6 }} notes={[bent, note(1, 5)]} />);
    const labels = getAllByTestId("bend-label");
    expect(labels).toHaveLength(1);
    expect(labels[0]).toHaveTextContent("↑full↓");
    expect(labels[0]).toHaveAttribute("aria-label", "bend full and release");
    // the label sits on the G string's finger, after the fretted note's name (D)
    expect(getByTestId("guitar").querySelector('[data-finger="2"] [data-role="played"]')?.textContent).toBe("D↑full↓");
  });
});
afterEachCleanup(cleanup);
