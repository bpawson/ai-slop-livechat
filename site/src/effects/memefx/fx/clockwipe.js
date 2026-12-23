// Clock wipe: the hand sweeps round from twelve and drags the next shot in with it.
// An old editing technique (home video editors had it on every menu).
import { sample, easeInOut } from '../core.js';
import { thunk } from '../audio.js';

export const id = 'clockwipe';
export const name = 'Clock wipe';
export const meme = 'The clock wipe from every old video editor: a hand sweeps round from twelve and the next shot fills in behind it.';

export function plan() { return { total: 1000 }; }

export function build(st, pl) {
  const T = pl.total; st.setTotal(T);
  st.order('to');
  const { W, H } = st, cx = W / 2, cy = H / 2, R = Math.hypot(W, H);
  st.anim(st.toEl, sample(T, (t) => {
    const k = easeInOut(t / T), sweep = 360 * k;
    const pts = [`${cx}px ${cy}px`];
    for (let i = 0; i <= 10; i++) {
      const ang = (-90 + sweep * i / 10) * Math.PI / 180;
      pts.push(`${(cx + Math.cos(ang) * R).toFixed(1)}px ${(cy + Math.sin(ang) * R).toFixed(1)}px`);
    }
    return { clipPath: `polygon(${pts.join(',')})` };
  }));
}

// a clockwork tick for each hour the hand passes, then a little bell
export function sound(c, out, t0, pl) {
  for (let i = 0; i < 12; i++) {
    const u = i / 12;
    // ticks follow the eased sweep so they bunch up in the middle like the hand
    const k = u < 0.5 ? Math.cbrt(u / 4) : 1 - Math.cbrt((1 - u) / 4);
    thunk(c, out, t0 + k * pl.total / 1000, { f0: 2400, f1: 1800, dur: 0.01, level: 0.12, noiseLevel: 0.18, lp: 6000, decay: 0.03 });
  }
  const t = t0 + pl.total / 1000;
  for (const [f, l] of [[1318, 0.16], [2637, 0.06], [3951, 0.03]]) {
    const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(l, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + 1.2);
  }
  return pl.total / 1000 + 1.2;
}
