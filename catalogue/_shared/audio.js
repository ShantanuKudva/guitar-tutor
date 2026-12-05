// Shared audio for catalogue mocks: warm plucked string (ported from v0) + metronome click.
(function () {
let ctx = null, bus = null; const cache = new Map();
function ensureAudio(){
  if (ctx) return;
  ctx = new (window.AudioContext||window.webkitAudioContext)();
  const sr = ctx.sampleRate;
  bus = ctx.createGain(); bus.gain.value = 0.9;
  // guitar body: low "air" resonance + wood resonance, tame the top end
  const air = ctx.createBiquadFilter(); air.type="peaking"; air.frequency.value=105; air.Q.value=1.4; air.gain.value=6;
  const wood = ctx.createBiquadFilter(); wood.type="peaking"; wood.frequency.value=230; wood.Q.value=1.2; wood.gain.value=3.5;
  const mud = ctx.createBiquadFilter(); mud.type="peaking"; mud.frequency.value=900; mud.Q.value=0.8; mud.gain.value=-2;
  const lp = ctx.createBiquadFilter(); lp.type="lowpass"; lp.frequency.value=3800; lp.Q.value=0.5;
  bus.connect(air); air.connect(wood); wood.connect(mud); mud.connect(lp);
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value=-18; comp.ratio.value=3; comp.attack.value=0.01; comp.release.value=0.25;
  // small room reverb from a generated impulse
  const irLen = Math.floor(sr*1.4), ir = ctx.createBuffer(2, irLen, sr);
  for (let ch=0; ch<2; ch++){ const d = ir.getChannelData(ch); let lpv=0;
    for (let i=0;i<irLen;i++){ lpv += 0.25*((Math.random()*2-1) - lpv); d[i] = lpv*Math.pow(1-i/irLen, 3.2); } }
  const verb = ctx.createConvolver(); verb.buffer = ir;
  const dry = ctx.createGain(); dry.gain.value = 0.85;
  const wet = ctx.createGain(); wet.gain.value = 0.28;
  lp.connect(dry); lp.connect(verb); verb.connect(wet);
  dry.connect(comp); wet.connect(comp); comp.connect(ctx.destination);
}
// Each pitch gets a few slightly different recordings so repeats never sound identical.
const VARIANTS = 4;
function makeBuffer(midi, v) {
  const sr = ctx.sampleRate, freq = 440 * Math.pow(2, (midi - 69) / 12), len = Math.floor(sr * 3);
  const Nf = sr / freq, N = Math.floor(Nf), frac = Nf - N;
  const buf = ctx.createBuffer(1, len, sr), d = buf.getChannelData(0), ring = new Float32Array(N);
  const soft = 0.28 + v * 0.05;                 // excitation smoothness
  let sm = 0; for (let i = 0; i < N; i++) { sm += soft * ((Math.random() * 2 - 1) - sm); ring[i] = sm; }
  for (let pass = 0; pass < 2; pass++) for (let i = 1; i < N; i++) ring[i] = 0.5 * (ring[i] + ring[i - 1]);
  const pos = Math.max(1, Math.round(N * (0.13 + v * 0.045))), ex = ring.slice(); // pluck position
  for (let i = 0; i < N; i++) ring[i] = ex[i] - 0.8 * ex[(i + pos) % N];
  let peak = 0; for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(ring[i])); for (let i = 0; i < N; i++) ring[i] /= peak || 1;
  const decay = 0.9985 - Math.max(0, midi - 45) * 0.00006 - v * 0.00004;
  const bright = Math.min(0.75, 0.4 + (midi - 40) * 0.008 + v * 0.02);
  const ap = (1 - frac) / (1 + frac); let apX = 0, apY = 0, lpv = 0, p = 0;
  for (let i = 0; i < len; i++) {
    const nx = (p + 1) % N, val = ring[p];
    const y = ap * val + apX - ap * apY; apX = val; apY = y; d[i] = y;
    lpv += bright * (0.5 * (val + ring[nx]) - lpv);
    ring[p] = decay * lpv; p = nx;
  }
  const att = Math.floor(sr * 0.003); for (let i = 0; i < att; i++) d[i] *= i / att;
  const rel = Math.floor(sr * 0.3); for (let i = 0; i < rel; i++) d[len - 1 - i] *= i / rel;
  return buf;
}
const live = new Set();
// pluck(midi, when?, { velocity=1, detune=0 }) -> handle { src, g } for glide/damp/stop
function pluck(midi, when, opts = {}) {
  ensureAudio();
  const v = Math.floor(Math.random() * VARIANTS), key = midi * 10 + v;
  if (!cache.has(key)) cache.set(key, makeBuffer(midi, v));
  const t = when ?? ctx.currentTime;
  const src = ctx.createBufferSource(); src.buffer = cache.get(key);
  src.detune.value = opts.detune ?? 0;
  const g = ctx.createGain();
  g.gain.value = 0.3 * (opts.velocity ?? 1) * (midi > 60 ? 0.85 : 1);
  src.connect(g).connect(bus); src.start(t);
  const h = { src, g, t };
  live.add(h); src.onended = () => live.delete(h);
  return h;
}
// a new note on the same string stops the old one, like a real string
function damp(h, when) { if (!h) return; const t = Math.max(when ?? ctx.currentTime, h.t); h.g.gain.setTargetAtTime(0, t, 0.025); }
// stop everything scheduled or ringing (pause)
function stopAll() {
  const now = ctx ? ctx.currentTime : 0;
  live.forEach((h) => { try { if (h.t > now) h.src.stop(); else h.g.gain.setTargetAtTime(0, now, 0.05); } catch (e) {} });
  clicks.forEach((o) => { try { o.stop(); } catch (e) {} }); clicks.clear();
}
const clicks = new Set();
function click(accent, when) {
  ensureAudio();
  const t = when ?? ctx.currentTime;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = accent ? 1600 : 1050;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(accent ? 0.35 : 0.22, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
  o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.07);
  clicks.add(o); o.onended = () => clicks.delete(o);
}
function resume() { ensureAudio(); if (ctx.state === "suspended") ctx.resume(); }
function glide(h, ratio, when) { if (!h) return; const t = when ?? ctx.currentTime; h.src.playbackRate.setValueAtTime(1, t); h.src.playbackRate.linearRampToValueAtTime(ratio, t + 0.08); }
const now = () => (ensureAudio(), ctx.currentTime);
window.GTAudio = { pluck, click, resume, glide, damp, stopAll, now };
})();
