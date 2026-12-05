import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedSong } from "@/lib/music/fixtures";
import { ImportProgress } from "./ImportProgress";

class MockEventSource {
  static instances: MockEventSource[] = [];
  onmessage: ((e: MessageEvent<string>) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  constructor(readonly url: string) {
    MockEventSource.instances.push(this);
  }
  close() {
    this.closed = true;
  }
  emit(data: unknown) {
    act(() =>
      this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent<string>),
    );
  }
}

const last = () =>
  MockEventSource.instances[MockEventSource.instances.length - 1];

describe("ImportProgress", () => {
  beforeEach(() => {
    MockEventSource.instances = [];
    vi.stubGlobal("EventSource", MockEventSource);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders steps from the event stream", () => {
    render(<ImportProgress jobId="7f2c" />);
    expect(last().url).toBe("/api/import/7f2c/events");

    const steps = screen.getByRole("list", { name: "Import steps" });
    expect(within(steps).getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getByText("Writing the lesson")).toBeInTheDocument();

    last().emit({
      type: "step",
      step: "save",
      status: "ok",
      label: "Saved the link",
      detail: "data/imports/7f2c/source/url.txt",
      ms: 100,
    });
    last().emit({
      type: "step",
      step: "read",
      status: "running",
      label: "Reading the tab",
    });

    expect(screen.getByText("Saved the link")).toBeInTheDocument();
    expect(
      screen.getByText("data/imports/7f2c/source/url.txt"),
    ).toBeInTheDocument();
    expect(screen.getByText("0.1s")).toBeInTheDocument();
    expect(screen.getByText("Reading the tab").closest("li")).toHaveAttribute(
      "data-status",
      "running",
    );
    expect(screen.getByLabelText("In progress")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "38",
    );

    last().emit({
      type: "step",
      step: "read",
      status: "ok",
      label: "Read the tab",
      ms: 600,
    });
    last().emit({
      type: "step",
      step: "build",
      status: "warn",
      label: "Built the song",
      detail: "2 attempts",
      ms: 38000,
    });
    expect(screen.getByText("Built the song").closest("li")).toHaveAttribute(
      "data-status",
      "warn",
    );
    expect(screen.getByText("38s")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "75",
    );
  });

  it("hands over the draft and closes on done", () => {
    const onDraft = vi.fn();
    const onDone = vi.fn();
    render(<ImportProgress jobId="a" onDraft={onDraft} onDone={onDone} />);
    last().emit({
      type: "draft",
      song: seedSong,
      lesson: "# L",
      warnings: ["w"],
    });
    expect(onDraft).toHaveBeenCalledWith({
      song: seedSong,
      lesson: "# L",
      warnings: ["w"],
    });
    last().emit({ type: "done" });
    expect(onDone).toHaveBeenCalled();
    expect(last().closed).toBe(true);
  });

  it("reports errors and stops the spinner", () => {
    const onError = vi.fn();
    render(<ImportProgress jobId="a" onError={onError} />);
    last().emit({
      type: "step",
      step: "build",
      status: "running",
      label: "Building the song",
    });
    last().emit({
      type: "error",
      message: "The tab is cut off",
      retryable: true,
    });
    expect(onError).toHaveBeenCalledWith({
      message: "The tab is cut off",
      retryable: true,
    });
    expect(last().closed).toBe(true);
    expect(screen.getByText("Building the song").closest("li")).toHaveAttribute(
      "data-status",
      "error",
    );
  });

  it("treats a dropped connection as a retryable failure", () => {
    const onError = vi.fn();
    render(<ImportProgress jobId="a" onError={onError} />);
    act(() => last().onerror?.());
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ retryable: true }),
    );
  });
});
