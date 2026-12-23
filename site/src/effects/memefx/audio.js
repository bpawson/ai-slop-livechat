// memefx audio: one AudioContext, a global on/off switch (off by default, remembered),
// and small synth helpers. Every sound here is synthesized in code: we own it outright.
// Each effect's sound is a function (ctx, out, t0, plan) so the same code plays live and
// renders offline (OfflineAudioContext) for recordings.

import { rng } from './core.js';

const KEY = 'memefx.sound';
let on = null;            // read lazily from storage on first use (no side effects on import)
let ctx = null;
let master = null;
let armed = false;
const listeners = new Set();

function isOn() {
  if (on === null) {
    on = false;
    try { on = localStorage.getItem(KEY) === '1'; } catch { /* storage blocked: stays off */ }
    if (on) arm();
  }
  return on;
}

// Sound may only start after a user gesture: if the remembered switch is on, unlock the
// context on the next pointer or key press (one listener, removed after it fires).
function arm() {
  if (armed || typeof window === 'undefined') return;
  armed = true;
  const unlock = () => {
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('keydown', unlock, true);
    armed = false;
    if (on) ensure();
  };
  window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
  window.addEventListener('keydown', unlock, { capture: true, passive: true });
}

function makeMaster(c) {
  const g = c.createGain();
  g.gain.value = 1;
  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -9; comp.knee.value = 4; comp.ratio.value = 12;
  comp.attack.value = 0.002; comp.release.value = 0.12;
  const lim = c.createGain(); lim.gain.value = 0.62; // keeps every effect under -6 dBFS (measured offline)
  g.connect(comp); comp.connect(lim); lim.connect(c.destination);
  return g;
}

function ensure() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC({ latencyHint: 'interactive' }); } catch { return null; }
    master = makeMaster(ctx);
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

export const sound = {
  get on() { return isOn(); },
  set(v) {
    on = !!v;
    try { localStorage.setItem(KEY, on ? '1' : '0'); } catch {}
    if (on) ensure(); else if (ctx && ctx.state === 'running') ctx.suspend().catch(() => {});
    listeners.forEach((f) => { try { f(on); } catch {} });
  },
  toggle() { this.set(!isOn()); return on; },
  onChange(f) { listeners.add(f); return () => listeners.delete(f); },
  get context() { return ctx; },
};

// Play an effect's sound now (if allowed). Returns the context time it starts at, or null.
export function playSound(fn, plan, lead = 0.03) {
  if (!isOn() || !fn) return null;
  const c = ensure();
  if (!c || c.state === 'closed') return null;
  const out = c.createGain();
  out.connect(master);
  const t0 = c.currentTime + lead;
  let endAt = 0;
  try { endAt = fn(c, out, t0, plan) || (plan.total / 1000 + 0.5); } catch (e) { console.error(e); }
  // disconnect the whole voice when it is done (no leaks across repeated runs)
  setTimeout(() => { try { out.disconnect(); } catch {} }, (endAt + lead + 0.6) * 1000);
  return t0;
}

// Render an effect's sound offline to a 16-bit mono wav (for recordings). lead = silence before.
export async function renderWav(fn, plan, { lead = 0, tail = 0.6, rate = 48000 } = {}) {
  const len = Math.ceil((lead + plan.total / 1000 + tail) * rate);
  const oc = new OfflineAudioContext(1, len, rate);
  const m = makeMaster(oc);
  const out = oc.createGain(); out.connect(m);
  fn(oc, out, lead, plan);
  const buf = await oc.startRendering();
  const data = buf.getChannelData(0);
  let peak = 0; for (let i = 0; i < data.length; i++) { const a = Math.abs(data[i]); if (a > peak) peak = a; }
  return { wav: encodeWav(data, rate), peak, peakDb: 20 * Math.log10(peak || 1e-9) };
}

function encodeWav(data, rate) {
  const n = data.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) { const s = Math.max(-1, Math.min(1, data[i])); v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return buf;
}

// ---------- synth helpers ----------
const noiseCache = new WeakMap();
// kind: 'white' | 'pink' | 'brown'. 3 s, deterministic, cached per context.
export function noise(c, kind = 'white') {
  let m = noiseCache.get(c);
  if (!m) { m = {}; noiseCache.set(c, m); }
  if (m[kind]) return m[kind];
  const len = Math.floor(c.sampleRate * 3);
  const b = c.createBuffer(1, len, c.sampleRate);
  const d = b.getChannelData(0);
  const r = rng(kind === 'white' ? 11 : kind === 'pink' ? 23 : 37);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
  for (let i = 0; i < len; i++) {
    const w = r() * 2 - 1;
    if (kind === 'white') d[i] = w;
    else if (kind === 'pink') {
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926;
    } else { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
  }
  m[kind] = b;
  return b;
}

// a looping noise source, started at a random offset
export function noiseSrc(c, kind, t0, t1, r = Math.random) {
  const s = c.createBufferSource();
  s.buffer = noise(c, kind); s.loop = true;
  s.start(t0, r() * 2.5); s.stop(t1);
  return s;
}

export function filt(c, type, freq, Q = 0.7) {
  const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = Q; return f;
}

export function gain(c, v = 0) { const g = c.createGain(); g.gain.value = v; return g; }

// chain(a, b, c...) connects in order, returns the last
export function chain(...nodes) { for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]); return nodes[nodes.length - 1]; }

// set a param to follow an array of values from t0 over dur seconds
export function curve(param, values, t0, dur) {
  const arr = values instanceof Float32Array ? values : Float32Array.from(values);
  param.cancelScheduledValues(t0);
  param.setValueAtTime(arr[0], t0);
  param.setValueCurveAtTime(arr, t0, Math.max(0.001, dur));
}

// simple percussive envelope on a gain param
export function env(param, t, a, peak, d, floor = 0.0001) {
  param.setValueAtTime(floor, t);
  param.linearRampToValueAtTime(peak, t + a);
  param.exponentialRampToValueAtTime(floor, t + a + d);
}

// a tiny synthetic room (short decaying noise impulse) - "a touch of 20 ms room"
const roomCache = new WeakMap();
export function room(c, len = 0.09) {
  const key = len;
  let m = roomCache.get(c); if (!m) { m = {}; roomCache.set(c, m); }
  if (!m[key]) {
    const n = Math.floor(c.sampleRate * len);
    const b = c.createBuffer(1, n, c.sampleRate);
    const d = b.getChannelData(0); const r = rng(77);
    for (let i = 0; i < n; i++) d[i] = (r() * 2 - 1) * Math.pow(1 - i / n, 3) * (i < c.sampleRate * 0.02 ? 1 : 0.5);
    m[key] = b;
  }
  const cv = c.createConvolver(); cv.normalize = true; cv.buffer = m[key];
  return cv;
}

// low thunk: sine drop + lowpassed noise burst (used for landings and booms)
export function thunk(c, out, t, { f0 = 70, f1 = 40, dur = 0.12, level = 0.8, noiseLevel = 0.5, lp = 800, decay = 0.28 } = {}) {
  const o = c.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = gain(c); env(g.gain, t, 0.004, level, decay);
  o.connect(g); g.connect(out); o.start(t); o.stop(t + decay + 0.05);
  if (noiseLevel > 0) {
    const n = noiseSrc(c, 'white', t, t + 0.12);
    const f = filt(c, 'lowpass', lp, 0.8);
    const ng = gain(c); env(ng.gain, t, 0.002, noiseLevel, 0.08);
    chain(n, f, ng, out);
  }
  return t + decay + 0.05;
}

// filtered noise whoosh (sweep from f0 to f1)
export function whoosh(c, out, t, dur, { f0 = 400, f1 = 3000, level = 0.4, Q = 1.2 } = {}) {
  const n = noiseSrc(c, 'pink', t, t + dur + 0.05);
  const f = filt(c, 'bandpass', f0, Q);
  f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = gain(c);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(level, t + dur * 0.7);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  chain(n, f, g, out);
  return t + dur;
}

// a plucked string-ish tone (Karplus-free: filtered saw with fast decay)
export function pluck(c, out, t, freq, { level = 0.25, decay = 0.9, bright = 3200, type = 'sawtooth' } = {}) {
  const o = c.createOscillator(); o.type = type; o.frequency.value = freq;
  const f = filt(c, 'lowpass', bright, 1);
  f.frequency.setValueAtTime(bright, t); f.frequency.exponentialRampToValueAtTime(Math.max(200, freq * 1.5), t + decay * 0.6);
  const g = gain(c); env(g.gain, t, 0.004, level, decay);
  chain(o, f, g, out); o.start(t); o.stop(t + decay + 0.05);
  return t + decay;
}

// a held pad chord
export function pad(c, out, t, dur, freqs, { level = 0.12, attack = 0.25, release = 0.5, cutoff = 1400 } = {}) {
  const g = gain(c);
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(level, t + attack);
  g.gain.setValueAtTime(level, t + dur - release); g.gain.linearRampToValueAtTime(0.0001, t + dur);
  const f = filt(c, 'lowpass', cutoff, 0.6);
  f.connect(g); g.connect(out);
  for (const fr of freqs) for (const det of [-7, 6]) {
    const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = fr; o.detune.value = det;
    o.connect(f); o.start(t); o.stop(t + dur + 0.05);
  }
  return t + dur;
}
