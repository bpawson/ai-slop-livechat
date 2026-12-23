// "X hours later" time card. The time-jump card is a technique; this one is our own plain
// design (Times on paper, a wonky hand underline) with our own synthesized cue.
import { at } from '../core.js';
import { pluck, thunk } from '../audio.js';

export const id = 'hourslater';
export const name = 'Three hours later';
export const meme = 'The "X hours later" time card: hard cut to a title card that tells you time has passed.';

export function plan({ r, opts }) {
  return { inAt: 60, outAt: 1900, total: 1960,
    title: opts.text || r.pick(['Three hours later.', 'Several renders later.', 'Two business days later.']),
    sub: opts.sub ?? '(the chat is still going)', tilt: r.range(-1.6, 1.6) };
}

export function build(st, pl) {
  const T = pl.total; st.setTotal(T);
  st.order('to');
  const big = Math.max(26, Math.min(72, st.W / 11));
  const card = st.div('', `position:absolute;inset:0;opacity:0;background:#f3eedf;color:#14110c;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;font-family:"Times New Roman",Times,serif;`);
  const h = document.createElement('div');
  h.textContent = pl.title;
  h.style.cssText = `font-size:${big}px;font-style:italic;line-height:1.05;transform:rotate(${pl.tilt}deg);padding:0 6%;`;
  const u = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  u.setAttribute('viewBox', '0 0 300 14'); u.setAttribute('preserveAspectRatio', 'none');
  u.style.cssText = `width:${Math.min(70, 40 + st.W / 40)}%;height:${big * 0.22}px;margin-top:${big * 0.12}px;overflow:visible;`;
  u.innerHTML = '<path d="M3 9 C 60 4, 110 12, 170 7 S 260 3, 297 8" fill="none" stroke="#14110c" stroke-width="3" stroke-linecap="round"/>';
  const s = document.createElement('div');
  s.textContent = pl.sub;
  s.style.cssText = `font-size:${big * 0.36}px;margin-top:${big * 0.25}px;color:#3b352a;`;
  card.append(h, u, s);
  const e = 0.5;
  st.anim(card, at(T, [[0, { opacity: 0 }], [pl.inAt - e, { opacity: 0 }], [pl.inAt, { opacity: 1 }], [pl.outAt - e, { opacity: 1 }], [pl.outAt, { opacity: 0 }]]));
  // the text breathes in a touch while it sits there
  st.anim(h, at(T, [[pl.inAt, { transform: `rotate(${pl.tilt}deg) scale(0.97)` }], [pl.outAt, { transform: `rotate(${pl.tilt}deg) scale(1.02)` }]]));
  st.anim(st.toEl, at(T, [[0, { opacity: 0 }], [pl.outAt - e, { opacity: 0 }], [pl.outAt, { opacity: 1 }]]));
  st.anim(st.fromEl, at(T, [[0, { opacity: 1 }], [pl.inAt - e, { opacity: 1 }], [pl.inAt, { opacity: 0 }]]));
}

// a deadpan two-note cue: low pluck, lower pluck, soft bump
export function sound(c, out, t0, pl) {
  const t = t0 + pl.inAt / 1000;
  thunk(c, out, t, { f0: 110, f1: 70, level: 0.35, noiseLevel: 0.15, decay: 0.25 });
  pluck(c, out, t + 0.05, 196, { level: 0.32, decay: 0.7, bright: 1600, type: 'triangle' });
  pluck(c, out, t + 0.45, 146.8, { level: 0.34, decay: 1.1, bright: 1200, type: 'triangle' });
  return pl.total / 1000;
}
