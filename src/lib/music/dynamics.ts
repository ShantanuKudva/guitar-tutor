import type { Dynamic } from "@/lib/song/schema";
import { FOUR_FOUR, accentAt, onPulse, type TimeSignature } from "./meter";

/** Overall gain per dynamic marking; mf = 1. */
export const DYN_GAIN: Readonly<Record<Dynamic, number>> = { pp: 0.5, p: 0.66, mp: 0.82, mf: 1, f: 1.2, ff: 1.35 };

export function dynamicGain(d: Dynamic | undefined): number {
  return d ? DYN_GAIN[d] : 1;
}

/**
 * Accent for a note on `tick` of a bar in meter `ts` (accentAt): bar start 1.12, other pulses 1, 8th-grid
 * and triplet offbeats 0.88, finer notes 0.8. Bass strings (D, A, E: index ≥ 3) on a pulse get ×1.08 for
 * the thumb. Deterministic: Natural feel's ±9% randomness is added by the audio layer.
 */
export function velocityFor(tick: number, string: number, ts: TimeSignature = FOUR_FOUR): number {
  let v = accentAt(tick, ts);
  if (string >= 3 && onPulse(tick, ts)) v *= 1.08;
  return v;
}
