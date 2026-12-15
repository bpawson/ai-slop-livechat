// YouTube Poop stutter: the frame repeats, mirrors, lurches and cuts. Techniques only, on
// our own footage; our own synthesized stutter. No volume spikes (kept at normal level).
import { sample, at } from '../core.js';
import { filt, gain, chain } from '../audio.js';

export const id = 'ytp';
export const name = 'YTP stutter';
export const meme = 'The YouTube Poop stutter: the same split second repeats, flips and lurches before it finally cuts.';

export function plan({ r }) {
  return { step: 115, reps: 4, lurchAt: 460, invertAt: 640, cutAt: 740, total: 1000, fx: r.range(0.35, 0.65), fy: r.range(0.35, 0.6) };
}

export function build(st, pl) {
  const T = pl.total; st.setTotal(T);
  st.order('to');
  st.fromEl.style.setProperty('transform-origin', `${pl.fx * 100}% ${pl.fy * 100}%`, 'important');
  st.anim(st.fromEl, sample(T, (t) => {
    let tr = 'scale(1)', f = 'invert(0) saturate(1)';
    if (t < pl.lurchAt) {
      const i = Math.floor(t / pl.step), k = (t % pl.step) / pl.step;
      const zoom = 1 + 0.16 * (k < 0.5 ? 1 : 0);
      tr = `scale(${i === 2 ? -zoom : zoom}, ${zoom})`;
    } else if (t < pl.invertAt) tr = 'scale(1.55, 1.55) rotate(7deg)';
    else if (t < pl.cutAt) { tr = 'scale(1.55, 1.55) rotate(7deg)'; f = 'invert(1) saturate(1.6)'; }
    return { transform: tr, filter: f, opacity: t < pl.cutAt ? 1 : 0 };
  }, 1000 / 120));
  st.anim(st.toEl, at(T, [[0, { opacity: 0, transform: 'scale(1)' }], [pl.cutAt - 0.5, { opacity: 0, transform: 'scale(1.12)' }], [pl.cutAt, { opacity: 1, transform: 'scale(1.12)' }],
    [pl.cutAt + 59, { opacity: 1, transform: 'scale(1.12)' }], [pl.cutAt + 60, { opacity: 1, transform: 'scale(1.05)' }], [pl.cutAt + 119, { opacity: 1, transform: 'scale(1.05)' }], [pl.cutAt + 120, { opacity: 1, transform: 'scale(1)' }]]));
}

// a vowel-ish "buh" repeated, then pitched up, then dragged down
export function sound(c, out, t0, pl) {
  const buh = (t, f, dur, lvl = 0.6) => {
    const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
    const f1 = filt(c, 'bandpass', 700, 6), f2 = filt(c, 'bandpass', 1150, 8);
    const g = gain(c); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(lvl, t + 0.006);
    g.gain.setValueAtTime(lvl, t + dur * 0.7); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const mix = gain(c, 1);
    o.connect(f1); o.connect(f2); chain(f1, mix); chain(f2, mix); chain(mix, g, out);
    o.start(t); o.stop(t + dur + 0.02);
  };
  for (let i = 0; i < pl.reps; i++) buh(t0 + i * pl.step / 1000, 140, pl.step / 1000 * 0.55);
  buh(t0 + pl.lurchAt / 1000, 210, 0.17, 0.64);
  buh(t0 + pl.invertAt / 1000, 95, 0.12, 0.6);
  return pl.total / 1000;
}
