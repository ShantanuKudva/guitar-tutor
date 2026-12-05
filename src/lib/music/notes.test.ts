import { describe, expect, it } from "vitest";
import { OPEN_MIDI, STRING_NAMES, midiFor, noteName, physFret, tuningToOpenMidi } from "./notes";

describe("notes", () => {
  it("has standard tuning high e first", () => {
    expect(OPEN_MIDI).toEqual([64, 59, 55, 50, 45, 40]);
    expect(STRING_NAMES).toEqual(["e", "B", "G", "D", "A", "E"]);
  });

  it("shifts tab frets by the capo", () => {
    expect(physFret(2, 1)).toBe(3);
    expect(midiFor(4, 0, 1)).toBe(46);
    expect(midiFor(0, 3, 0)).toBe(67);
  });

  it("names sounding and shape notes", () => {
    // A string open with capo 1 sounds A♯ / B♭
    expect(noteName(4, 0, 1)).toBe("A♯");
    expect(noteName(4, 0, 1, { flats: true })).toBe("B♭");
    expect(noteName(4, 0, 1, { sounding: false })).toBe("A");
    expect(noteName(1, 1, 0)).toBe("C");
  });

  it("derives open-string MIDI from a tuning written low to high", () => {
    expect(tuningToOpenMidi(["E", "A", "D", "G", "B", "E"])).toEqual([64, 59, 55, 50, 45, 40]);
    expect(tuningToOpenMidi(["D", "A", "D", "G", "B", "E"])).toEqual([64, 59, 55, 50, 45, 38]);
    expect(tuningToOpenMidi(["E♭", "A♭", "D♭", "G♭", "B♭", "E♭"])).toEqual([63, 58, 54, 49, 44, 39]);
  });
});
