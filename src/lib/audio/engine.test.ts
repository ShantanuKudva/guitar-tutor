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

import { AudioEngine, planEvent } from "./engine";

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

  it("Natural feel nudges timing, velocity and tuning within bounds", () => {
    for (let i = 0; i < 50; i++) {
      const [n] = planEvent([notes[0]], 10, { slot: 4, capo: 0, dynGain: 1, natural: true });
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
});
