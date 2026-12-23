// Star wipe: the home-video-editor classic (and the joke about it). Technique only.
import { sample, easeInOut } from '../core.js';
import { whoosh } from '../audio.js';

export const id = 'starwipe';
export const name = 'Star wipe';
export const meme = 'The star wipe: the next shot bursts out of a growing star, the most overused home-video transition ever.';

export function plan() { return { total: 1100 }; }

export function build(st, pl) {
  const T = pl.total; st.setTotal(T);
  st.order('to');
  const { W, H } = st, cx = W / 2, cy = H / 2;
  const Rend = Math.hypot(W, H) / 2 / 0.4 * 1.06;
  st.anim(st.toEl, sample(T, (t) => {
    const k = easeInOut(t / T), R = Math.max(0.01, Rend * k), a = -90 + 72 * k;
    const pts = [];
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? R * 0.4 : R, ang = (a + i * 36) * Math.PI / 180;
      pts.push(`${(cx + Math.cos(ang) * r).toFixed(1)}px ${(cy + Math.sin(ang) * r).toFixed(1)}px`);
    }
    return { clipPath: `polygon(${pts.join(',')})` };
  }));
}

// a twinkly rising arpeggio over a soft whoosh
export function sound(c, out, t0, pl) {
  whoosh(c, out, t0, pl.total / 1000, { f0: 500, f1: 5000, level: 0.22, Q: 0.9 });
  const notes = [784, 988, 1175, 1568, 1976, 2349];
  notes.forEach((f, i) => {
    const t = t0 + 0.08 + i * 0.12;
    const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f;
    const o2 = c.createOscillator(); o2.type = 'sine'; o2.frequency.value = f * 2.01;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.24, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
    const g2 = c.createGain(); g2.gain.value = 0.3;
    o.connect(g); o2.connect(g2); g2.connect(g); g.connect(out);
    o.start(t); o2.start(t); o.stop(t + 0.5); o2.stop(t + 0.5);
  });
  return pl.total / 1000 + 0.3;
}
