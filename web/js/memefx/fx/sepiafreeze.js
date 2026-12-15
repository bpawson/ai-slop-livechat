// Sepia freeze, "to be continued". Freeze + sepia + plain words are a technique. NOT the
// anime's pointed arrow graphic and NOT its song: our words in a default font, our own sting
// (two plucked strings and a held suspended pad).
import { at, sample, easeOut, freezeVideos } from '../core.js';
import { pluck, pad } from '../audio.js';

export const id = 'sepiafreeze';
export const name = 'To be continued';
export const meme = 'The sepia "to be continued" freeze: the moment stops, goes brown, and the words slide in.';

export function plan({ opts }) {
  return { freezeAt: 380, textAt: 520, cutAt: 2700, total: 2760, text: opts.text || 'to be continued →' };
}

export function build(st, pl) {
  const T = pl.total; st.setTotal(T);
  st.order('to');
  st.cue(pl.freezeAt, () => { st.onCleanup(freezeVideos(st.fromEl)); });
  st.anim(st.fromEl, sample(T, (t) => {
    const k = t < pl.freezeAt ? 0 : easeOut((t - pl.freezeAt) / 260);
    return { filter: `sepia(${k}) saturate(${1 - 0.25 * k}) contrast(${1 + 0.08 * k}) brightness(${1 - 0.06 * k})`, transform: `scale(${1 + 0.02 * k})`, opacity: t < pl.cutAt ? 1 : 0 };
  }));
  st.anim(st.toEl, at(T, [[0, { opacity: 0 }], [pl.cutAt - 0.5, { opacity: 0 }], [pl.cutAt, { opacity: 1 }]]));
  const fs = Math.max(16, Math.min(40, st.W / 22));
  const tag = st.div('', `position:absolute;left:4%;bottom:7%;opacity:0;padding:.25em .6em .3em;background:#f1e3c2;color:#2b1d0e;border:2px solid #2b1d0e;font:bold ${fs}px/1 Arial, Helvetica, sans-serif;white-space:nowrap;`);
  tag.textContent = pl.text;
  st.anim(tag, sample(T, (t) => {
    const k = t < pl.textAt ? 0 : easeOut((t - pl.textAt) / 300);
    return { transform: `translateX(${(-1 + k) * 120}%)`, opacity: t < pl.textAt || t >= pl.cutAt ? 0 : 1 };
  }));
}

// a cliffhanger sting of our own: two plucks into a held sus2 pad (under 3 s)
export function sound(c, out, t0, pl) {
  const t = t0 + pl.freezeAt / 1000;
  pluck(c, out, t, 220, { level: 0.3, decay: 1.2, bright: 2600 });
  pluck(c, out, t + 0.16, 329.6, { level: 0.28, decay: 1.4, bright: 2600 });
  pad(c, out, t + 0.12, 2.0, [146.8, 220, 329.6, 392], { level: 0.07, attack: 0.5, release: 0.6, cutoff: 1500 });
  return pl.total / 1000;
}
