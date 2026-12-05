import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ChordDiagram } from "../ChordDiagram";
import { seed } from "./helpers";

afterEach(cleanup);

const rowLabels = (svg: Element) =>
  [...svg.querySelectorAll("text")].filter((t) => t.getAttribute("x") === "3").map((t) => t.textContent);

describe("ChordDiagram", () => {
  it("treats the capo as the nut: F sits right under it with real-fret row labels", () => {
    const { container, getByTestId } = render(<ChordDiagram name="F" shape={seed.chords.F} capo={1} />);
    const svg = container.querySelector("svg")!;
    expect(getByTestId("chord-capo")).toHaveTextContent("capo 1");
    expect(rowLabels(svg)).toEqual(["2", "3", "4", "5"]);
    // barre drawn on the first row under the capo, finger 2 on row 2, fingers 3 and 4 on row 3
    const barre = [...svg.querySelectorAll("rect")].find((r) => r.getAttribute("height") === "14")!;
    const rowY = (row: number) => 40 + (row - 0.5) * 18;
    expect(Number(barre.getAttribute("y")) + 7).toBe(rowY(1));
    const dots = [...svg.querySelectorAll("circle")].map((c) => [c.nextElementSibling?.textContent, Number(c.getAttribute("cy"))]);
    expect(dots).toContainEqual(["2", rowY(2)]);
    expect(dots).toContainEqual(["3", rowY(3)]);
    expect(dots).toContainEqual(["4", rowY(3)]);
    expect(svg).toHaveTextContent("F shape · capo 1");
  });

  it("is unchanged without a capo", () => {
    const { container, queryByTestId } = render(<ChordDiagram name="Am" shape={seed.chords.Am} />);
    expect(queryByTestId("chord-capo")).toBeNull();
    expect(rowLabels(container.querySelector("svg")!)).toEqual(["1", "2", "3", "4"]);
  });
});
