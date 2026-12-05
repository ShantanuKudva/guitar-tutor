import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DeclinePart } from "./DeclinePart";
import { labelTabRows } from "./TabPart";

describe("DeclinePart", () => {
  it("renders the reason and suggestions, and clicking one asks it", async () => {
    const onAsk = vi.fn();
    render(
      <DeclinePart
        input={{ reason: "That's a coding question.", suggestions: ["How do I play F?", "What tempo should I use?"] }}
        onAsk={onAsk}
      />,
    );
    expect(screen.getByText("I can only help with guitar and this song")).toBeInTheDocument();
    expect(screen.getByText("That's a coding question.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "What tempo should I use?" }));
    expect(onAsk).toHaveBeenCalledWith("What tempo should I use?");
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });
});

describe("labelTabRows", () => {
  it("adds string names unless present", () => {
    expect(labelTabRows(["--0--", "--1--", "--0--", "--2--", "--3--", "-----"])[5]).toBe("E|-----");
    const labelled = ["e|-0-", "B|-1-", "G|-0-", "D|-2-", "A|-3-", "E|---"];
    expect(labelTabRows(labelled)).toEqual(labelled);
  });
});
