import { describe, expect, it } from "vitest";
import { DYN_GAIN, velocityFor } from "./dynamics";

describe("dynamics", () => {
  it("maps markings to gain with mf = 1", () => {
    expect(DYN_GAIN).toEqual({ pp: 0.5, p: 0.66, mp: 0.82, mf: 1, f: 1.2, ff: 1.35 });
  });

  it("accents downbeat > beat > 8th > 16th, with heavier bass on beats", () => {
    expect(velocityFor(0, 0)).toBeCloseTo(1.12);
    expect(velocityFor(24, 0)).toBeCloseTo(1);
    expect(velocityFor(12, 0)).toBeCloseTo(0.88);
    expect(velocityFor(6, 0)).toBeCloseTo(0.8);
    expect(velocityFor(96, 4)).toBeCloseTo(1.12 * 1.08);
    expect(velocityFor(24, 3)).toBeCloseTo(1.08);
    expect(velocityFor(12, 5)).toBeCloseTo(0.88);
  });
});
