import { describe, expect, it } from "vitest";
import { DYN_GAIN, velocityFor } from "./dynamics";

describe("dynamics", () => {
  it("maps markings to gain with mf = 1", () => {
    expect(DYN_GAIN).toEqual({ pp: 0.5, p: 0.66, mp: 0.82, mf: 1, f: 1.2, ff: 1.35 });
  });

  it("accents downbeat > beat > 8th > 16th, with heavier bass on beats", () => {
    expect(velocityFor(0, 0)).toBeCloseTo(1.12);
    expect(velocityFor(4, 0)).toBeCloseTo(1);
    expect(velocityFor(2, 0)).toBeCloseTo(0.88);
    expect(velocityFor(1, 0)).toBeCloseTo(0.8);
    expect(velocityFor(16, 4)).toBeCloseTo(1.12 * 1.08);
    expect(velocityFor(4, 3)).toBeCloseTo(1.08);
    expect(velocityFor(2, 5)).toBeCloseTo(0.88);
  });
});
