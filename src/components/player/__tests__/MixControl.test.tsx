import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MixControl } from "../MixControl";
import { getGuitarVolume, setGuitarVolume } from "@/lib/audio/engine";
import { installDomPolyfills } from "./helpers";

installDomPolyfills();

describe("MixControl", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    setGuitarVolume(1);
  });

  it("shows guitar and vocals levels and seeds vocals at 60% by default", () => {
    const setVocals = vi.fn();
    render(<MixControl vocalsVolume={0.6} setVocalsVolume={setVocals} vocalsEnabled />);
    expect(screen.getByRole("group", { name: "Mix" })).toBeInTheDocument();
    expect(screen.getByText("100%")).toBeInTheDocument();
    expect(screen.getByText("60%")).toBeInTheDocument();
    expect(setVocals).toHaveBeenCalledWith(0.6);
  });

  it("restores a saved vocals level", () => {
    localStorage.setItem("gt-vocals-volume", "0.35");
    const setVocals = vi.fn();
    render(<MixControl vocalsVolume={0.35} setVocalsVolume={setVocals} vocalsEnabled />);
    expect(setVocals).toHaveBeenCalledWith(0.35);
  });

  it("guitar volume is shared, clamped to 150% and remembered", () => {
    setGuitarVolume(2);
    expect(getGuitarVolume()).toBe(1.5);
    expect(localStorage.getItem("gt-guitar-volume")).toBe("1.5");
  });
});
