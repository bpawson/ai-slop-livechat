// Iris out / iris in: the old cartoon circle that closes on the scene and opens on the next.
// A silent-film technique; our own slide-whistle sound.
import { sample, easeIn, easeOut, clamp } from '../core.js';

export const id = 'iris';
export const name = 'Iris out';
export const meme = 'The old cartoon iris: a black circle closes in on the scene, waits a beat, then opens on the next one.';

export function plan() { return { close: 520, hold: 260, open: 520, total: 1300 }; }

export function build(st, pl) {
  const T = pl.total; st.setTotal(T);
  st.order('from');
  if (st.back) st.back.style.background = '#000';
  const R = Math.hypot(st.W, st.H) / 2 + 2, small = Math.min(st.W, st.H) * 0.09;
  const mid = pl.close + pl.hold;
  st.anim(st.fromEl, sample(T, (t) => {
    let r;
    if (t < pl.close) r = R - (R - small) * easeIn(t / pl.close);
    else if (t < pl.close + pl.hold * 0.6) r = small;
    else r = small * (1 - clamp((t - pl.close - pl.hold * 0.6) / (pl.hold * 0.4), 0, 1));
    return { clipPath: `circle(${r.toFixed(1)}px at 50% 50%)`, opacity: t < mid ? 1 : 0 };
  }));
  st.anim(st.toEl, sample(T, (t) => {
    const r = t < mid ? 0 : R * easeOut((t - mid) / pl.open);
    return { clipPath: `circle(${r.toFixed(1)}px at 50% 50%)`, opacity: t < mid ? 0 : 1 };
  }));
  if (st.back) st.anim(st.back, sample(T, (t) => ({ opacity: t < T - 20 ? 1 : 0 })));
}

// slide whistle down, a beat, slide whistle up
export function sound(c, out, t0, pl) {
  const glide = (t, dur, f0, f1) => {
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const lfo = c.createOscillator(); lfo.frequency.value = 7; const lg = c.createGain(); lg.gain.value = 18;
    lfo.connect(lg); lg.connect(o.frequency);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.28, t + 0.04);
    g.gain.setValueAtTime(0.28, t + dur - 0.06); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(out); o.start(t); lfo.start(t); o.stop(t + dur + 0.02); lfo.stop(t + dur + 0.02);
  };
  glide(t0, pl.close / 1000, 1400, 330);
  glide(t0 + (pl.close + pl.hold) / 1000, pl.open / 1000, 330, 1400);
  return pl.total / 1000;
}
