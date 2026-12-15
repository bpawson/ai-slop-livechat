// Boom punch-in: the snap zoom + shake + deep boom used under every reaction moment.
// The zoom and shake are technique; the boom is our own synth (sine drop + grit + room),
// not the famous sample.
import { sample, easeOut, shakeAt, clamp } from '../core.js';
import { gain, filt, chain, noiseSrc, room } from '../audio.js';

export const id = 'boompunch';
export const name = 'Boom punch-in';
export const meme = 'The reaction punch-in: a snap zoom, a shake and a deep boom, then hard cut.';

export function plan({ r, opts }) {
  return { hit: 40, cutAt: 330, total: 820, fx: opts.focusX ?? r.range(0.42, 0.58), fy: opts.focusY ?? r.range(0.4, 0.55), ph: r() * 6 };
}

export function build(st, pl) {
  const T = pl.total; st.setTotal(T);
  st.order('to');
  st.fromEl.style.setProperty('transform-origin', `${pl.fx * 100}% ${pl.fy * 100}%`, 'important');
  const amp = Math.max(6, st.W * 0.012);
  st.anim(st.fromEl, sample(T, (t) => {
    const k = easeOut(clamp((t - pl.hit) / 90, 0, 1));
    const [x, y] = shakeAt(t, pl.hit, amp, 300, 26, pl.ph);
    return { transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${(1 + 0.34 * k).toFixed(4)})`, opacity: t < pl.cutAt ? 1 : 0 };
  }));
  st.anim(st.toEl, sample(T, (t) => {
    const k = easeOut(clamp((t - pl.cutAt) / 380, 0, 1));
    const [x, y] = shakeAt(t, pl.cutAt, amp * 0.6, 280, 22, pl.ph + 1);
    return { transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${(1.14 - 0.14 * k).toFixed(4)})`, opacity: t < pl.cutAt ? 0 : 1 };
  }));
  // one soft flash on the hit (a single flash, well under 3 a second)
  const fl = st.div('', 'position:absolute;inset:0;background:#fff;opacity:0;');
  st.anim(fl, sample(T, (t) => ({ opacity: t < pl.hit + 60 ? 0 : (0.28 * Math.exp(-(t - pl.hit - 60) / 70)).toFixed(3) })));
}

export function sound(c, out, t0, pl) {
  const t = t0 + (pl.hit + 50) / 1000;
  const bus = gain(c, 1);
  const dry = gain(c, 0.8), wet = gain(c, 0.35), rm = room(c, 0.9);
  bus.connect(dry); dry.connect(out); bus.connect(rm); rm.connect(wet); wet.connect(out);
  // body: sine drop through a soft clipper for weight
  const o = c.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(92, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.7);
  const sh = c.createWaveShaper();
  const cv = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; cv[i] = Math.tanh(2.6 * x) / Math.tanh(2.6); }
  sh.curve = cv;
  const g = gain(c); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(1, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.95);
  const lp = filt(c, 'lowpass', 900, 0.7);
  chain(o, sh, g, lp, bus); o.start(t); o.stop(t + 1);
  // the hit: a short low noise thump
  const n = noiseSrc(c, 'brown', t, t + 0.2);
  const nl = filt(c, 'lowpass', 600, 0.8); const ng = gain(c);
  ng.gain.setValueAtTime(0.0001, t); ng.gain.exponentialRampToValueAtTime(0.9, t + 0.003); ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
  chain(n, nl, ng, bus);
  return pl.total / 1000 + 1;
}
