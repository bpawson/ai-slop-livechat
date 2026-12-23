// Hitmarker cut: little white X marks pop on the screen with a dry tick, then it cuts.
// The X shape and the shake are technique; the tick is our own synth (not the game's).
import { sample, at, easeOut, shakeAt, clamp } from '../core.js';

export const id = 'hitmarker';
export const name = 'Hitmarker';
export const meme = 'The montage-parody hitmarker: a white X and a dry tick on every "hit", then cut.';

export function plan({ r }) {
  const hits = [0, 330, 660].map((t) => ({ t: t + 30, x: r.range(0.25, 0.75), y: r.range(0.25, 0.7), ph: r() * 6 }));
  return { hits, cutAt: 960, total: 1200 };
}

const X = '<svg viewBox="-10 -10 20 20" width="100%" height="100%" aria-hidden="true"><g stroke="#fff" stroke-width="2.2" stroke-linecap="square"><path d="M-8 -8 L-3 -3 M8 -8 L3 -3 M-8 8 L-3 3 M8 8 L3 3"/></g><g stroke="#000" stroke-width="0.6" opacity=".55" fill="none"><path d="M-8.6 -7.4 L-3.6 -2.4 M8.6 -7.4 L3.6 -2.4 M-8.6 8.6 L-3.6 3.6 M8.6 8.6 L3.6 3.6"/></g></svg>';

export function build(st, pl) {
  const T = pl.total; st.setTotal(T);
  st.order('to');
  const amp = Math.max(3, st.W * 0.005);
  st.anim(st.fromEl, sample(T, (t) => {
    let x = 0, y = 0;
    for (const h of pl.hits) { const [a, b] = shakeAt(t, h.t, amp, 140, 30, h.ph); x += a; y += b; }
    const k = easeOut(clamp((t - pl.hits[2].t) / 200, 0, 1));
    return { transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${(1 + 0.05 * k).toFixed(4)})`, opacity: t < pl.cutAt ? 1 : 0 };
  }));
  st.anim(st.toEl, at(T, [[0, { opacity: 0 }], [pl.cutAt - 0.5, { opacity: 0 }], [pl.cutAt, { opacity: 1 }]]));
  const size = Math.max(28, Math.min(64, st.W * 0.05));
  for (const h of pl.hits) {
    const m = st.div('', `position:absolute;left:${h.x * st.W - size / 2}px;top:${h.y * st.H - size / 2}px;width:${size}px;height:${size}px;opacity:0;`);
    m.innerHTML = X;
    st.anim(m, at(T, [[h.t - 1, { opacity: 0, transform: 'scale(1.5)' }], [h.t, { opacity: 1, transform: 'scale(1.35)' }], [h.t + 60, { opacity: 1, transform: 'scale(1)' }], [h.t + 200, { opacity: 0, transform: 'scale(0.95)' }]]));
  }
}

// a 2 ms click plus a short 3 kHz blip per hit
export function sound(c, out, t0, pl) {
  for (const h of pl.hits) {
    const t = t0 + h.t / 1000;
    const b = c.createBuffer(1, Math.ceil(c.sampleRate * 0.003), c.sampleRate);
    const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    const s = c.createBufferSource(); s.buffer = b;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2000;
    const g = c.createGain(); g.gain.value = 0.55;
    s.connect(hp); hp.connect(g); g.connect(out); s.start(t);
    const o = c.createOscillator(); o.type = 'square'; o.frequency.value = 3000;
    const og = c.createGain(); og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(0.12, t + 0.002); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
    o.connect(og); og.connect(out); o.start(t); o.stop(t + 0.06);
  }
  return pl.total / 1000;
}
