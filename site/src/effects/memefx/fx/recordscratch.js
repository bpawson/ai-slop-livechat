// Record scratch, freeze frame: the "yep, that's me" opener. Technique only; our own line,
// our own synthesized scratch (no recording).
import { at, sample, easeOut, freezeVideos, layer } from '../core.js';
import { noiseSrc, filt, gain, chain, thunk } from '../audio.js';

export const id = 'recordscratch';
export const name = 'Record scratch';
export const meme = 'Record scratch, freeze frame, "yep, that\'s me": the narrator stops the film to explain how we got here.';

export function plan({ r, opts }) {
  const freezeAt = 80, cutAt = 2150, total = 2400;
  return { freezeAt, cutAt, total, line: opts.text || r.pick([
    'Yep, that\'s my chat. You\'re probably wondering how it got like this.',
    'Yep, that\'s us. Bet you\'re wondering how the chat got this cooked.',
  ]) };
}

export function build(st, pl) {
  const T = pl.total; st.setTotal(T);
  st.order('to');
  st.cue(pl.freezeAt, () => { const thaw = freezeVideos(st.fromEl); st.onCleanup(thaw); });
  // freeze: snap in a little, drain the colour
  st.anim(st.fromEl, sample(T, (t) => {
    const k = t < pl.freezeAt ? 0 : easeOut((t - pl.freezeAt) / 140);
    return { transform: `scale(${1 + 0.06 * k})`, filter: `grayscale(${0.7 * k}) contrast(${1 + 0.15 * k})`, opacity: t < pl.cutAt ? 1 : 0 };
  }));
  st.anim(st.toEl, at(T, [[0, { opacity: 0 }], [pl.cutAt - 0.5, { opacity: 0 }], [pl.cutAt, { opacity: 1 }]]));
  // the caption, typed on like a hasty subtitle
  const cap = layer(st, '', `left:4%;bottom:7%;max-width:78%;padding:.45em .7em;background:#000;color:#fff;font:bold ${Math.max(14, Math.min(26, st.W / 32))}px/1.3 Arial, Helvetica, sans-serif;`);
  const words = pl.line.split(' ');
  words.forEach((w, i) => { const s = document.createElement('span'); s.textContent = w + ' '; s.style.opacity = '0'; cap.appendChild(s);
    const t0 = 420 + i * 95; st.anim(s, at(T, [[0, { opacity: 0 }], [t0 - 0.5, { opacity: 0 }], [t0, { opacity: 1 }], [pl.cutAt - 0.5, { opacity: 1 }], [pl.cutAt, { opacity: 0 }]])); });
  st.anim(cap, at(T, [[0, { opacity: 0 }], [399, { opacity: 0 }], [400, { opacity: 1 }], [pl.cutAt - 0.5, { opacity: 1 }], [pl.cutAt, { opacity: 0 }]]));
}

// two quick needle strokes (forward, back) then the frozen silence
export function sound(c, out, t0, pl) {
  const t = t0 + pl.freezeAt / 1000 - 0.03;
  const stroke = (ts, dur, f0, f1, lvl) => {
    const n = noiseSrc(c, 'white', ts, ts + dur + 0.02);
    const bp = filt(c, 'bandpass', f0, 5);
    bp.frequency.setValueAtTime(f0, ts); bp.frequency.exponentialRampToValueAtTime(f1, ts + dur * 0.6); bp.frequency.exponentialRampToValueAtTime(f0 * 0.7, ts + dur);
    const g = gain(c); g.gain.setValueAtTime(0.0001, ts); g.gain.exponentialRampToValueAtTime(lvl, ts + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, ts + dur);
    chain(n, bp, g, out);
    const o = c.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(f0 / 4, ts); o.frequency.exponentialRampToValueAtTime(f1 / 4, ts + dur * 0.6); o.frequency.exponentialRampToValueAtTime(f0 / 6, ts + dur);
    const lp = filt(c, 'lowpass', 1800, 1); const og = gain(c); og.gain.setValueAtTime(0.0001, ts); og.gain.exponentialRampToValueAtTime(lvl * 0.35, ts + 0.01); og.gain.exponentialRampToValueAtTime(0.0001, ts + dur);
    chain(o, lp, og, out); o.start(ts); o.stop(ts + dur + 0.02);
  };
  stroke(t, 0.13, 700, 2600, 0.9);
  stroke(t + 0.14, 0.16, 2400, 500, 0.8);
  // the needle lifting: a dull click
  thunk(c, out, t + 0.33, { f0: 160, f1: 90, dur: 0.04, level: 0.25, noiseLevel: 0.3, lp: 2500, decay: 0.08 });
  // a soft thump on the cut back to the film
  thunk(c, out, t0 + pl.cutAt / 1000, { f0: 90, f1: 50, level: 0.4, noiseLevel: 0.2, decay: 0.2 });
  return pl.total / 1000;
}
