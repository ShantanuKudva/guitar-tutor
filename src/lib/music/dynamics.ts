import type { Dynamic } from "@/lib/song/schema";

/** Overall gain per dynamic marking; mf = 1. */
export const DYN_GAIN: Readonly<Record<Dynamic, number>> = { pp: 0.5, p: 0.66, mp: 0.82, mf: 1, f: 1.2, ff: 1.35 };

export function dynamicGain(d: Dynamic | undefined): number {
  return d ? DYN_GAIN[d] : 1;
}

/**
 * Accent within a bar of 16 slots: downbeat 1.12, other beats 1, 8th offbeats 0.88, 16ths 0.8.
 * Bass strings (D, A, E: index ≥ 3) on a beat get ×1.08 for the thumb.
 * Deterministic: Natural feel's ±9% randomness is added by the audio layer.
 */
export function velocityFor(slot: number, string: number): number {
  let v = slot % 16 === 0 ? 1.12 : slot % 4 === 0 ? 1 : slot % 2 === 0 ? 0.88 : 0.8;
  if (string >= 3 && slot % 4 === 0) v *= 1.08;
  return v;
}
