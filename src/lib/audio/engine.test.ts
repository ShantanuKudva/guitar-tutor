import { describe, expect, it, vi } from "vitest";

const nodes: { midi: number; when: number; opts: Record<string, unknown>; stop: ReturnType<typeof vi.fn>; ramp: ReturnType<typeof vi.fn> }[] = [];
let failLoad = false;
vi.mock("soundfont-player", () => ({
  instrument: vi.fn(async () => {
    if (failLoad) throw new Error("offline");
    return {
      play: (midi: number, when: number, opts: Record<string, unknown>) => {
        const n = { midi, when, opts, stop: vi.fn(), ramp: vi.fn() };
        nodes.push(n);
        return { stop: n.stop, source: { playbackRate: { setValueAtTime: vi.fn(), linearRampToValueAtTime: n.ramp } } };
      },
      stop: vi.fn(),
    };
  }),
}));

import { AudioEngine, planBend, planEvent, strumDirection } from "./engine";
import { FOUR_FOUR, secondsPerTick } from "@/lib/music/meter";
import { parseRiff } from "@/lib/music/tab";

const param = () => ({ value: 0, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), setTargetAtTime: vi.fn() });
const node = () => ({ connect: vi.fn((n) => n), disconnect: vi.fn() });
function fakeContext() {
  const ctx = {
    currentTime: 1,
    sampleRate: 8000,
    state: "running",
    destination: node(),
    resume: vi.fn(),
    close: vi.fn(),
    createGain: () => ({ ...node(), gain: param() }),
    createDynamicsCompressor: () => ({ ...node(), threshold: param(), ratio: param(), attack: param(), release: param() }),
    createConvolver: () => ({ ...node(), buffer: null }),
    createBiquadFilter: () => ({ ...node(), type: "", frequency: param(), Q: param(), gain: param() }),
    createBuffer: (ch: number, len: number) => ({ getChannelData: () => new Float32Array(len) }),
    createBufferSource: () => ({ ...node(), buffer: null, detune: param(), playbackRate: param(), start: vi.fn(), stop: vi.fn(), onended: null }),
    createOscillator: () => ({ ...node(), frequency: param(), start: vi.fn(), stop: vi.fn(), onended: null }),
  };
  return ctx as unknown as AudioContext;
}

describe("planEvent", () => {
  const notes = [
    { s: 1, f: 1, slide: false },
    { s: 4, f: 0, slide: false },
  ];

  it("rolls low to high, adds the capo and applies accent × dynamic", () => {
    const plan = planEvent(notes, 10, { slot: 0, capo: 1, dynGain: 0.82, natural: false });
    expect(plan.map((n) => n.string)).toEqual([4, 1]);
    expect(plan.map((n) => n.midi)).toEqual([46, 61]);
    expect(plan[0].when).toBe(10);
    expect(plan[1].when).toBeCloseTo(10.008);
    expect(plan[0].velocity).toBeCloseTo(1.12 * 1.08 * 0.82); // downbeat + thumb on the A string
    expect(plan[1].velocity).toBeCloseTo(1.12 * 0.82);
    expect(plan.every((n) => n.detune === 0)).toBe(true);
  });

  it("plans a bend as a pitch glide: up 30 ms after the pick, released at 60% of the note", () => {
    const spt = secondsPerTick(60); // 1/24 s per tick
    const [n] = planEvent([{ s: 2, f: 7, slide: false, bend: { amount: 2, release: true } }], 10, {
      slot: 0,
      capo: 0,
      dynGain: 1,
      natural: false,
      secPerTick: spt,
      span: 48, // two beats until the next note: 2 s
    });
    expect(n.midi).toBe(62); // G string fret 7 = D; the bend raises it in the engine, not here
    expect(n.bend).toEqual({ semitones: 2, upAt: 10.03, glide: 0.12, downAt: 10 + 1.2 });
    // a bend without release just goes up; a note's own duration wins over the gap to the next note
    const [held] = planEvent([{ s: 1, f: 8, slide: false, bend: { amount: 1 }, duration: 6 }], 0, {
      slot: 0,
      capo: 0,
      dynGain: 1,
      natural: false,
      secPerTick: spt,
      span: 96,
    });
    expect(held.bend).toEqual({ semitones: 1, upAt: 0.03, glide: 0.0625 });
    expect(planBend({ amount: 0.5, release: true }, 1, 0.1)).toEqual({ semitones: 0.5, upAt: 1.03, glide: 0.04, downAt: 1.15 });
    // muted notes never bend, and plain notes carry no bend
    expect(planEvent([{ s: 1, f: 8, slide: false, mute: true, bend: { amount: 1 } }], 0, { slot: 0, capo: 0, dynGain: 1, natural: false })[0].bend).toBeUndefined();
    expect(planEvent([{ s: 1, f: 8, slide: false }], 0, { slot: 0, capo: 0, dynGain: 1, natural: false })[0].bend).toBeUndefined();
  });

  it("Natural feel nudges timing, velocity and tuning within bounds", () => {
    for (let i = 0; i < 50; i++) {
      const [n] = planEvent([notes[0]], 10, { slot: 24, capo: 0, dynGain: 1, natural: true });
      expect(n.when).toBeGreaterThanOrEqual(10 - 0.006);
      expect(n.when).toBeLessThanOrEqual(10 + 0.014);
      expect(n.velocity).toBeGreaterThanOrEqual(0.9);
      expect(n.velocity).toBeLessThanOrEqual(1.1);
      expect(Math.abs(n.detune)).toBeLessThanOrEqual(4);
    }
  });
});

describe("AudioEngine", () => {
  it("plays samples, damps the previous note on the same string and glides slides", async () => {
    nodes.length = 0;
    const engine = new AudioEngine(fakeContext);
    await engine.load();
    expect(engine.status).toBe("samples");
    engine.play([{ string: 1, midi: 61, when: 2, velocity: 1, detune: 0, slide: false }]);
    engine.play([{ string: 1, midi: 63, when: 3, velocity: 1, detune: 0, slide: true }]);
    expect(nodes).toHaveLength(1); // the slide re-uses the ringing note
    expect(nodes[0].ramp).toHaveBeenCalledWith(Math.pow(2, 2 / 12), 3.08);
    engine.play([{ string: 1, midi: 60, when: 4, velocity: 1, detune: 0, slide: false }]);
    expect(nodes).toHaveLength(2);
    expect(nodes[0].stop).toHaveBeenCalledWith(4);
    engine.play([{ string: 2, midi: 55, when: 4, velocity: 1, detune: 0, slide: false }]);
    expect(nodes[1].stop).not.toHaveBeenCalled();
  });

  it("falls back to the Karplus–Strong synth when samples can't load", async () => {
    failLoad = true;
    const engine = new AudioEngine(fakeContext);
    await engine.load();
    expect(engine.status).toBe("synth");
    expect(engine.fallbackReason).toBe("offline");
    expect(() => engine.play([{ string: 0, midi: 64, when: 2, velocity: 1, detune: 0, slide: false }])).not.toThrow();
    failLoad = false;
  });

  it("bends a picked note with the slide glide: up after the attack, back down on release", async () => {
    nodes.length = 0;
    const engine = new AudioEngine(fakeContext);
    await engine.load();
    const bend = { semitones: 2, upAt: 2.03, glide: 0.1, downAt: 2.4 };
    engine.play([{ string: 2, midi: 62, when: 2, velocity: 1, detune: 0, slide: false, bend }]);
    expect(nodes).toHaveLength(1);
    const up = Math.pow(2, 2 / 12);
    expect(nodes[0].ramp).toHaveBeenNthCalledWith(1, up, 2.03 + 0.1);
    expect(nodes[0].ramp).toHaveBeenNthCalledWith(2, 1, 2.4 + 0.1);
  });

describe("strumming", () => {
  const chord = [0, 1, 2, 3, 4, 5].map((s) => ({ s, f: 0, slide: false })); // all six strings

  it("down strokes on the beat roll low to high across all strings", () => {
    const plan = planEvent(chord, 10, { slot: 0, capo: 0, dynGain: 1, natural: false });
    expect(plan.map((n) => n.string)).toEqual([5, 4, 3, 2, 1, 0]);
    for (let i = 1; i < plan.length; i++) expect(plan[i].when).toBeGreaterThan(plan[i - 1].when);
    expect(plan[0].velocity).toBeGreaterThan(plan[5].velocity);
  });

  it("up strokes on the & roll high to low, catch only the top four strings and are softer", () => {
    const down = planEvent(chord, 10, { slot: 0, capo: 0, dynGain: 1, natural: false });
    const up = planEvent(chord, 10, { slot: 12, capo: 0, dynGain: 1, natural: false });
    expect(up.map((n) => n.string)).toEqual([0, 1, 2, 3]);
    expect(up[0].velocity).toBeLessThan(down[0].velocity);
    expect(strumDirection(6)).toBe("up");
    expect(strumDirection(24)).toBe("down");
  });

  it("strums triplets from their place in the beat: a swung pair is down-up, a full triplet down-up-down", () => {
    // swing: beat and "let"
    expect([0, 16, 24, 40].map((t) => strumDirection(t))).toEqual(["down", "up", "down", "up"]);
    // a full triplet: the "let" turns into a down stroke
    expect([0, 8, 16].map((t) => strumDirection(t, FOUR_FOUR, true))).toEqual(["down", "up", "down"]);
    // 6/8: each dotted beat's three eighths go down-up-down, 16ths between are ups
    const six = { beats: 6, unit: 8 };
    expect([0, 12, 24, 36, 48, 60].map((t) => strumDirection(t, six))).toEqual(["down", "up", "down", "down", "up", "down"]);
    expect(strumDirection(6, six)).toBe("up");
    // planEvent takes parseRiff's direction when it is given
    const up = planEvent(chord, 10, { slot: 16, capo: 0, dynGain: 1, natural: false });
    expect(up.map((n) => n.string)).toEqual([0, 1, 2, 3]);
    const down = planEvent(chord, 10, { slot: 16, capo: 0, dynGain: 1, natural: false, dir: "down" });
    expect(down.map((n) => n.string)).toEqual([5, 4, 3, 2, 1, 0]);
  });

  it("parseRiff works out triplet strums for each event", () => {
    const riff = {
      id: "t",
      name: "t",
      length: 96,
      chords: [{ name: "E", slot: 0 }],
      // beat 1: a full triplet; beat 2: swung pair
      notes: [0, 8, 16, 24, 40].flatMap((slot) => [0, 1, 2].map((string) => ({ slot, string, fret: 0 }))),
    };
    expect(parseRiff(riff).events.map((e) => e.dir)).toEqual(["down", "up", "down", "down", "up"]);
  });

  it("strums quicker when loud than when soft", () => {
    const loud = planEvent(chord, 10, { slot: 0, capo: 0, dynGain: 1.35, natural: false });
    const soft = planEvent(chord, 10, { slot: 0, capo: 0, dynGain: 0.5, natural: false });
    const width = (p: { when: number }[]) => p[p.length - 1].when - p[0].when;
    expect(width(loud)).toBeLessThan(width(soft));
    expect(width(loud)).toBeGreaterThan(0.01);
    expect(width(soft)).toBeLessThan(0.04);
  });

  it("accents beat 1 over a backbeat over an offbeat", () => {
    const v = (slot: number) => planEvent(chord, 10, { slot, capo: 0, dynGain: 1, natural: false })[0].velocity;
    expect(v(0)).toBeGreaterThan(v(24));
    expect(v(24)).toBeGreaterThan(v(48)); // beat 3 is a plain down stroke
    expect(v(24)).toBeGreaterThan(v(12));
  });

  it("accents the bar start and the pulses in 6/8, with no backbeat", () => {
    const six = { beats: 6, unit: 8 } as const;
    const v = (slot: number) => planEvent(chord, 10, { slot, capo: 0, dynGain: 1, natural: false, meter: six })[0].velocity;
    expect(v(0)).toBeGreaterThan(v(36));
    expect(v(36)).toBeGreaterThan(v(48) * 0.99); // 48 is an up stroke: softer
  });
});
});
