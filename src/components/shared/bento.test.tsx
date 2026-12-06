import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Bento, BentoItem, type BentoSpan } from "./bento";

const SPANS: BentoSpan[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

describe("Bento", () => {
  afterEach(cleanup);

  it("is a 12-column grid with a 12px gap and no role", () => {
    render(<Bento data-testid="grid">x</Bento>);
    const grid = screen.getByTestId("grid");
    expect(grid).toHaveClass("grid", "grid-cols-12", "gap-3");
    expect(grid).not.toHaveAttribute("role");
  });

  it("merges className and forwards props", () => {
    render(
      <Bento id="g" data-testid="grid" className="items-start">
        x
      </Bento>,
    );
    const grid = screen.getByTestId("grid");
    expect(grid).toHaveAttribute("id", "g");
    expect(grid).toHaveClass("grid", "grid-cols-12", "items-start");
  });

  it.each(SPANS)("span=%i is full width below 700px and %i columns from 1100px", (n) => {
    render(
      <Bento>
        <Bento.Item span={n} data-testid="item">
          x
        </Bento.Item>
      </Bento>,
    );
    const item = screen.getByTestId("item");
    expect(item).toHaveClass("col-span-12", `min-[1100px]:col-span-${n}`, "min-[700px]:col-span-12");
  });

  it.each(SPANS)("md=%i sets the span from 700px", (n) => {
    render(
      <Bento>
        <Bento.Item span={4} md={n} data-testid="item">
          x
        </Bento.Item>
      </Bento>,
    );
    expect(screen.getByTestId("item")).toHaveClass("col-span-12", `min-[700px]:col-span-${n}`, "min-[1100px]:col-span-4");
  });

  it("defaults to full width at every breakpoint", () => {
    render(
      <Bento>
        <Bento.Item data-testid="item">x</Bento.Item>
      </Bento>,
    );
    expect(screen.getByTestId("item")).toHaveClass("col-span-12", "min-[700px]:col-span-12", "min-[1100px]:col-span-12");
  });

  it("gives every item min-w-0 so content can't widen its track", () => {
    render(
      <Bento>
        <Bento.Item span={4} data-testid="a">
          x
        </Bento.Item>
        <Bento autoFit>
          <Bento.Item data-testid="b">y</Bento.Item>
        </Bento>
      </Bento>,
    );
    expect(screen.getByTestId("a")).toHaveClass("min-w-0");
    expect(screen.getByTestId("b")).toHaveClass("min-w-0");
  });

  it("forwards props and className on items, and renders children", () => {
    render(
      <Bento>
        <Bento.Item span={6} role="listitem" className="extra">
          <span>Hello bento</span>
        </Bento.Item>
      </Bento>,
    );
    const item = screen.getByRole("listitem");
    expect(item).toHaveClass("extra", "min-[1100px]:col-span-6");
    expect(screen.getByText("Hello bento")).toBeInTheDocument();
  });

  it("auto-fit mode uses repeat(auto-fit, minmax) and items drop their spans", () => {
    render(
      <Bento autoFit minItemWidth={280} data-testid="grid">
        <Bento.Item span={4} md={6} data-testid="item">
          x
        </Bento.Item>
      </Bento>,
    );
    const grid = screen.getByTestId("grid");
    expect(grid).toHaveClass("grid-cols-[repeat(auto-fit,minmax(280px,1fr))]");
    expect(grid).not.toHaveClass("grid-cols-12");
    expect(screen.getByTestId("item").className).not.toMatch(/col-span/);
  });

  it("auto-fit defaults to a 240px minimum", () => {
    render(<Bento autoFit data-testid="grid" />);
    expect(screen.getByTestId("grid")).toHaveClass("grid-cols-[repeat(auto-fit,minmax(240px,1fr))]");
  });

  it("exports BentoItem as Bento.Item", () => {
    expect(BentoItem).toBe(Bento.Item);
  });
});
