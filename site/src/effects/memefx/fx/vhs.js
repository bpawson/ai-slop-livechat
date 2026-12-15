// VHS rewind: tracking bands, colour fringing, jitter and an on-screen REW, then PLAY on the
// next shot. Technique only; our own tape-whine synth.
import { sample, steps, clamp } from '../core.js';
import { noiseSrc, filt, gain, chain, thunk } from '../audio.js';

export const id = 'vhs';
export const name = 'VHS rewind';
export const meme = 'The VHS rewind: the picture tears and jitters with REW on screen, then clunks into PLAY on the next shot.';

export function plan({ r }) {
  return { cutAt: 950, total: 1650, ph: [r() * 6, r() * 6, r() * 6] };
}

export function build(st, pl) {
  const T = pl.total; st.setTotal(T);
  st.order('to');
  const jit = (t, amt) => {
    const s = t / 1000;
    return [Math.sin(s * 91 + pl.ph[0]) * Math.sin(s * 37) * amt, (Math.sin(s * 143 + pl.ph[1]) > 0.7 ? 1 : 0) * amt * 1.4, Math.sin(s * 61 + pl.ph[2]) * amt * 0.25];
  };
  const fringe = (a) => `drop-shadow(${a.toFixed(1)}px 0 0 rgba(255,0,60,.55)) drop-shadow(${(-a).toFixed(1)}px 0 0 rgba(0,220,255,.5)) saturate(1.35) contrast(1.12)`;
  st.anim(st.fromEl, sample(T, (t) => {
    const k = clamp(t / 160, 0, 1);
    const [x, y, sk] = jit(t, 5 * k);
    return { transform: `translate(${x.toFixed(1)}px, ${(y - 6 * k).toFixed(1)}px) skewX(${sk.toFixed(2)}deg) scaleY(${1 + 0.03 * k})`, filter: fringe(3 * k), opacity: t < pl.cutAt ? 1 : 0 };
  }));
  st.anim(st.toEl, sample(T, (t) => {
    const k = 1 - clamp((t - pl.cutAt) / 380, 0, 1);
    const [x, y, sk] = jit(t, 4 * k);
    return { transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) skewX(${sk.toFixed(2)}deg)`, filter: fringe(2.5 * k), opacity: t < pl.cutAt ? 0 : 1 };
  }));
  // scanlines and tracking bands
  const lines = st.div('', 'position:absolute;inset:0;opacity:0;background:repeating-linear-gradient(rgba(0,0,0,.28) 0 1px, transparent 1px 3px);');
  st.anim(lines, sample(T, (t) => ({ opacity: (t < pl.cutAt ? 0.9 : 0.9 * (1 - clamp((t - pl.cutAt) / 500, 0, 1))).toFixed(2) })));
  for (let i = 0; i < 3; i++) {
    const h = st.H * (0.05 + 0.04 * i);
    const b = st.div('', `position:absolute;left:-2%;width:104%;top:0;height:${h}px;opacity:0;background:repeating-linear-gradient(90deg,rgba(255,255,255,.75) 0 2px,rgba(160,160,160,.35) 2px 5px,rgba(255,255,255,.1) 5px 11px);filter:blur(.6px);mix-blend-mode:normal;`);
    const speed = 1.2 + i * 0.5, off = i / 3;
    st.anim(b, sample(T, (t) => {
      const u = ((t / 1000) * speed + off) % 1;
      const y = st.H * (1.05 - u * 1.2);
      const o = t < pl.cutAt ? 0.75 : 0.75 * (1 - clamp((t - pl.cutAt) / 300, 0, 1));
      return { transform: `translateY(${y.toFixed(1)}px)`, opacity: o.toFixed(2) };
    }));
  }
  // on-screen display (blinks at 2 Hz)
  const fs = Math.max(14, Math.min(34, st.W / 26));
  const osd = (txt, t0, t1, blink) => {
    const d = st.div('', `position:absolute;left:4%;top:6%;opacity:0;color:#fff;font:bold ${fs}px/1 "Courier New", Courier, monospace;letter-spacing:.06em;text-shadow:2px 2px 0 #000, -1px -1px 0 #000;`);
    d.textContent = txt;
    const ch = [];
    for (let t = t0; t < t1; t += 500) { ch.push([t, 1]); if (blink) ch.push([Math.min(t1, t + 330), 0]); }
    ch.push([t1, 0]);
    st.anim(d, steps(T, 'opacity', 0, ch));
  };
  osd('◀◀ REW', 40, pl.cutAt, true);
  osd('PLAY ▶', pl.cutAt + 30, T - 60, false);
}

// tape whine rising with a motor wobble, hiss, then the mechanical clunk into play
export function sound(c, out, t0, pl) {
  const t1 = t0 + pl.cutAt / 1000;
  const o = c.createOscillator(); o.type = 'sawtooth';
  o.frequency.setValueAtTime(240, t0); o.frequency.exponentialRampToValueAtTime(820, t1);
  const lfo = c.createOscillator(); lfo.frequency.value = 9; const lg = gain(c, 22); lfo.connect(lg); lg.connect(o.frequency);
  const bp = filt(c, 'bandpass', 1200, 1.5); const g = gain(c);
  g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.16, t0 + 0.12); g.gain.setValueAtTime(0.16, t1 - 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t1);
  chain(o, bp, g, out); o.start(t0); lfo.start(t0); o.stop(t1 + 0.02); lfo.stop(t1 + 0.02);
  const n = noiseSrc(c, 'white', t0, t1 + 0.4);
  const hp = filt(c, 'highpass', 3500, 0.7); const ng = gain(c);
  ng.gain.setValueAtTime(0.0001, t0); ng.gain.exponentialRampToValueAtTime(0.09, t0 + 0.1); ng.gain.setValueAtTime(0.09, t1); ng.gain.exponentialRampToValueAtTime(0.0001, t1 + 0.4);
  chain(n, hp, ng, out);
  thunk(c, out, t1, { f0: 180, f1: 90, dur: 0.05, level: 0.45, noiseLevel: 0.5, lp: 3000, decay: 0.12 });
  thunk(c, out, t1 + 0.07, { f0: 120, f1: 70, dur: 0.05, level: 0.3, noiseLevel: 0.3, lp: 1500, decay: 0.1 });
  return pl.total / 1000;
}
