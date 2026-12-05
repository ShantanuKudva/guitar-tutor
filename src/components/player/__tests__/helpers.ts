import seedJson from "../../../../seed/songs/capo-study-no-1/song.json";
import { SongSchema, type Song } from "@/lib/song/schema";
import type { PlannedNote, PlayerEngine, SoundStatus } from "@/lib/audio/engine";

export const seed: Song = SongSchema.parse(seedJson);

/** Engine whose clock is Date.now(), so vi fake timers drive both the clock and setTimeout. */
export class FakeEngine implements PlayerEngine {
  status: SoundStatus = "samples";
  played: PlannedNote[][] = [];
  clicks: { accent: boolean; when?: number }[] = [];
  stops = 0;
  subscribe() {
    return () => {};
  }
  load() {
    return Promise.resolve();
  }
  now() {
    return Date.now() / 1000;
  }
  resume() {}
  play(notes: readonly PlannedNote[]) {
    this.played.push([...notes]);
  }
  click(accent: boolean, when?: number) {
    this.clicks.push({ accent, when });
  }
  stopAll() {
    this.stops++;
  }
}

/** jsdom gaps that Radix and the player touch. */
export function installDomPolyfills() {
  const g = globalThis as Record<string, unknown>;
  g.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  if (!window.matchMedia)
    window.matchMedia = ((q: string) => ({
      matches: false,
      media: q,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
  window.scrollBy = () => {};
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
}
