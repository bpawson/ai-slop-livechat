// Spinning newspaper headline (old film trope, technique only). Our own paper, our own
// masthead and headline, no real newspaper.
import { at, sample, easeOut, clamp } from '../core.js';
import { whoosh, thunk } from '../audio.js';

export const id = 'newspaper';
export const name = 'Spinning newspaper';
export const meme = 'The spinning newspaper: a front page whirls up to the camera and slams to a stop on the headline.';

export function plan({ r, opts }) {
  return { spin: 1150, landAt: 1250, cutAt: 2500, total: 2560, turns: 3, tilt: r.range(-4, 4),
    headline: opts.text || r.pick(['LOCAL CHAT GETS COMPLETELY OUT OF HAND', 'MAN PUTS FAKE CHAT ON VIDEO, NOBODY NOTICES', 'CHAT IS "SO BACK", SAYS CHAT']),
    masthead: opts.masthead || 'The Daily Slop' };
}

const esc = (x) => String(x).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

function paper(st, pl) {
  const w = Math.min(st.W * 0.78, st.H * 0.95 * 1.25), h = w / 1.25;
  const p = st.div('', `position:absolute;left:${(st.W - w) / 2}px;top:${(st.H - h) / 2}px;width:${w}px;height:${h}px;opacity:0;background:#ece6d6;color:#111;padding:${w * 0.035}px;box-sizing:border-box;font-family:"Times New Roman",Times,serif;box-shadow:0 ${w * 0.02}px ${w * 0.05}px rgba(0,0,0,.6);display:flex;flex-direction:column;gap:${w * 0.012}px;overflow:hidden;`);
  const u = w / 100;
  p.innerHTML = `
    <div style="display:flex;justify-content:space-between;font:${u * 1.5}px Arial,sans-serif;border-bottom:1px solid #111;padding-bottom:${u * 0.6}px"><span>VOL. 1 NO. 1</span><span>FIVE CENTS</span><span>LATE EDITION</span></div>
    <div style="font:bold ${u * 7.2}px/1 'Times New Roman',Times,serif;text-align:center;letter-spacing:-.01em">${esc(pl.masthead)}</div>
    <div style="border-top:3px double #111;border-bottom:1px solid #111;height:${u * 0.6}px"></div>
    <div style="font:900 ${u * 6.4}px/1.02 Georgia,'Times New Roman',serif;text-align:center;text-transform:uppercase">${esc(pl.headline)}</div>
    <div style="display:grid;grid-template-columns:1.2fr 1fr 1fr;gap:${u * 2}px;flex:1;min-height:0">
      <div style="background:repeating-linear-gradient(45deg,#bdb6a3 0 ${u * 0.5}px,#d6d0bf ${u * 0.5}px ${u}px);border:1px solid #111"></div>
      <div class="cols"></div><div class="cols"></div>
    </div>`;
  for (const c of p.querySelectorAll('.cols')) {
    c.style.cssText = `background:repeating-linear-gradient(#111 0 ${u * 0.45}px,transparent ${u * 0.45}px ${u * 1.5}px);opacity:.55`;
  }
  return p;
}

export function build(st, pl) {
  const T = pl.total; st.setTotal(T);
  st.order('to');
  const dim = st.div('', 'position:absolute;inset:0;background:#000;opacity:0;');
  st.anim(dim, sample(T, (t) => ({ opacity: t >= pl.cutAt ? 0 : 0.85 * clamp(t / 300, 0, 1) })));
  const p = paper(st, pl);
  st.anim(p, sample(T, (t) => {
    const k = clamp(t / pl.spin, 0, 1), e = easeOut(k);
    const rot = (1 - e) * 360 * pl.turns + pl.tilt;
    let s = 0.04 + 0.96 * e;
    if (t > pl.landAt) { const q = t - pl.landAt; s += 0.03 * Math.sin(q / 60 * Math.PI) * Math.exp(-q / 90); }
    return { transform: `rotate(${rot.toFixed(2)}deg) scale(${s.toFixed(4)})`, opacity: t >= pl.cutAt ? 0 : 1 };
  }));
  st.anim(st.toEl, at(T, [[0, { opacity: 0 }], [pl.cutAt - 0.5, { opacity: 0 }], [pl.cutAt, { opacity: 1 }]]));
  st.anim(st.fromEl, at(T, [[0, { opacity: 1 }], [pl.cutAt - 0.5, { opacity: 1 }], [pl.cutAt, { opacity: 0 }]]));
}

export function sound(c, out, t0, pl) {
  whoosh(c, out, t0 + 0.02, pl.spin / 1000, { f0: 250, f1: 2600, level: 0.5, Q: 1.4 });
  whoosh(c, out, t0 + 0.3, pl.spin / 1000 - 0.3, { f0: 600, f1: 4200, level: 0.25, Q: 3 });
  thunk(c, out, t0 + pl.landAt / 1000 - 0.08, { f0: 120, f1: 55, dur: 0.1, level: 0.85, noiseLevel: 0.55, lp: 1500, decay: 0.3 });
  return pl.total / 1000;
}
