/*
 * Karplus–Strong plucked string, ported from catalogue/_shared/audio.js. Used as the fallback voice
 * when the steel-string samples can't be loaded (offline, blocked CDN, decode error).
 * Browser-only: needs an AudioContext.
 */

export type PluckOptions = { velocity?: number; detune?: number };

/** A sounding (or scheduled) note. */
export type KarplusVoice = {
  readonly start: number;
  stop(when: number): void;
  /** Pitch ratio `ratio` reached `dur` seconds after `when`, starting from ratio `from` (slides and bends). */
  glide(ratio: number, when: number, from?: number, dur?: number): void;
};

/** Each pitch gets a few slightly different "recordings" so repeats never sound identical. */
const VARIANTS = 4;

export class KarplusSynth {
  private readonly cache = new Map<number, AudioBuffer>();
  private readonly live = new Set<{ src: AudioBufferSourceNode; g: GainNode; t: number }>();
  private readonly input: GainNode;

  /** `destination` is the shared room bus (reverb + compressor) owned by the engine. */
  constructor(
    private readonly ctx: AudioContext,
    destination: AudioNode,
  ) {
    // guitar body: low "air" resonance + wood resonance, tame the top end
    const bus = ctx.createGain();
    bus.gain.value = 0.9;
    const air = peaking(ctx, 105, 1.4, 6);
    const wood = peaking(ctx, 230, 1.2, 3.5);
    const mud = peaking(ctx, 900, 0.8, -2);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 3800;
    lp.Q.value = 0.5;
    bus.connect(air);
    air.connect(wood);
    wood.connect(mud);
    mud.connect(lp);
    lp.connect(destination);
    this.input = bus;
  }

  pluck(midi: number, when: number, opts: PluckOptions = {}): KarplusVoice {
    const { ctx } = this;
    const v = Math.floor(Math.random() * VARIANTS);
    const key = midi * 10 + v;
    let buf = this.cache.get(key);
    if (!buf) this.cache.set(key, (buf = makeBuffer(ctx, midi, v)));
    const t = Math.max(when, ctx.currentTime);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.detune.value = opts.detune ?? 0;
    const g = ctx.createGain();
    g.gain.value = 0.3 * (opts.velocity ?? 1) * (midi > 60 ? 0.85 : 1);
    src.connect(g).connect(this.input);
    src.start(t);
    const h = { src, g, t };
    this.live.add(h);
    src.onended = () => this.live.delete(h);
    return {
      start: t,
      // a new note on the same string stops the old one, like a real string
      stop: (at) => g.gain.setTargetAtTime(0, Math.max(at, t), 0.025),
      glide: (ratio, at, from = 1, dur = 0.08) => {
        src.playbackRate.setValueAtTime(from, at);
        src.playbackRate.linearRampToValueAtTime(ratio, at + dur);
      },
    };
  }

  /** Cancel notes scheduled to start after `from` (tempo change); ringing notes keep ringing. */
  cancelFuture(from: number) {
    this.live.forEach((h) => {
      if (h.t <= from) return;
      try {
        h.src.stop();
      } catch {
        // already stopped
      }
      this.live.delete(h);
    });
  }

  /** Stop everything scheduled or ringing (pause). */
  stopAll() {
    const now = this.ctx.currentTime;
    this.live.forEach((h) => {
      try {
        if (h.t > now) h.src.stop();
        else h.g.gain.setTargetAtTime(0, now, 0.05);
      } catch {
        // already stopped
      }
    });
  }
}

function peaking(ctx: AudioContext, freq: number, q: number, gain: number) {
  const f = ctx.createBiquadFilter();
  f.type = "peaking";
  f.frequency.value = freq;
  f.Q.value = q;
  f.gain.value = gain;
  return f;
}

function makeBuffer(ctx: AudioContext, midi: number, v: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const freq = 440 * Math.pow(2, (midi - 69) / 12);
  const len = Math.floor(sr * 3);
  const Nf = sr / freq;
  const N = Math.floor(Nf);
  const frac = Nf - N;
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  const ring = new Float32Array(N);
  const soft = 0.28 + v * 0.05; // excitation smoothness
  let sm = 0;
  for (let i = 0; i < N; i++) {
    sm += soft * (Math.random() * 2 - 1 - sm);
    ring[i] = sm;
  }
  for (let pass = 0; pass < 2; pass++) for (let i = 1; i < N; i++) ring[i] = 0.5 * (ring[i] + ring[i - 1]);
  const pos = Math.max(1, Math.round(N * (0.13 + v * 0.045))); // pluck position
  const ex = ring.slice();
  for (let i = 0; i < N; i++) ring[i] = ex[i] - 0.8 * ex[(i + pos) % N];
  let peak = 0;
  for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(ring[i]));
  for (let i = 0; i < N; i++) ring[i] /= peak || 1;
  const decay = 0.9985 - Math.max(0, midi - 45) * 0.00006 - v * 0.00004;
  const bright = Math.min(0.75, 0.4 + (midi - 40) * 0.008 + v * 0.02);
  const ap = (1 - frac) / (1 + frac);
  let apX = 0;
  let apY = 0;
  let lpv = 0;
  let p = 0;
  for (let i = 0; i < len; i++) {
    const nx = (p + 1) % N;
    const val = ring[p];
    const y = ap * val + apX - ap * apY;
    apX = val;
    apY = y;
    d[i] = y;
    lpv += bright * (0.5 * (val + ring[nx]) - lpv);
    ring[p] = decay * lpv;
    p = nx;
  }
  const att = Math.floor(sr * 0.003);
  for (let i = 0; i < att; i++) d[i] *= i / att;
  const rel = Math.floor(sr * 0.3);
  for (let i = 0; i < rel; i++) d[len - 1 - i] *= i / rel;
  return buf;
}
