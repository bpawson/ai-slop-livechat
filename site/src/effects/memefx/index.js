// memefx: real meme transitions, recreated as techniques in our own code, with sounds we
// synthesize ourselves. No dependencies.
//
//   const { transition, sound } = await import('../effects/memefx/index.js'); // only on pages that use it
//   await transition('cinderblock', fromEl, toEl, { direction: 'left' });
//
// fromEl is the screen showing now, toEl the one to show (hide it with the `hidden`
// attribute). The library puts toEl over fromEl's box for the run, then leaves toEl showing
// and sets fromEl.hidden = true (pass { hideFrom: false } to skip that). Screens work best
// as position: relative/absolute blocks of the same size (slides, frames, panels).
//
// Sound is OFF until the visitor turns it on: call sound.set(true) from a click (it is
// remembered). Reduced motion = an instant cut, no sound.

import { rng, makeStage, runStage, cut, prefersReducedMotion, clock } from './core.js';
import { sound, playSound, renderWav } from './audio.js';
import * as cinderblock from './fx/cinderblock.js';
import * as recordscratch from './fx/recordscratch.js';
import * as hourslater from './fx/hourslater.js';
import * as sepiafreeze from './fx/sepiafreeze.js';
import * as newspaper from './fx/newspaper.js';
import * as starwipe from './fx/starwipe.js';
import * as clockwipe from './fx/clockwipe.js';
import * as iris from './fx/iris.js';
import * as boompunch from './fx/boompunch.js';
import * as hitmarker from './fx/hitmarker.js';
import * as ytp from './fx/ytp.js';
import * as vhs from './fx/vhs.js';

// ranked by how fast a viewer says "oh, THAT one" (crew meme research, 2026-11-08)
const REG = new Map();
/** Add a transition: an object (or module) with { id, name, meme, plan, build, sound?, preload?, directions? }. */
export function register(fx) { REG.set(fx.id, fx); }
[cinderblock, recordscratch, hourslater, sepiafreeze, newspaper, starwipe, clockwipe, iris, boompunch, hitmarker, ytp, vhs].forEach(register);

export const list = () => [...REG.values()].map(({ id, name, meme, directions }) => ({ id, name, meme, directions: directions || [] }));
export { sound, clock };

export function preload() { return Promise.all([...REG.values()].map((f) => (f.preload ? f.preload() : null))); }

// One run (or pending start) per screen. A newer call on the same screens settles the older
// one first: a running one is finished, one still loading is cut to its end state.
const busy = new WeakMap();
function settle(el) {
  const t = busy.get(el);
  if (!t) return;
  busy.delete(t.fromEl); busy.delete(t.toEl);
  if (t.run) t.run.finish();
  else if (!t.cancelled) { t.cancelled = true; cut(t.fromEl, t.toEl, t.opts); }
}

function makePlan(fx, stage, opts) {
  const seed = opts.seed ?? Math.floor(Math.random() * 1e9);
  const r = rng(seed);
  const pl = fx.plan({ W: stage.W, H: stage.H, dir: opts.direction || (fx.directions && fx.directions[0]) || 'left', r, opts });
  pl.seed = seed;
  return { pl, r };
}

export async function transition(name, fromEl, toEl, opts = {}) {
  // 'random' = roulette: any transition, or one from opts.pool (e.g. ['starwipe', 'clockwipe', 'iris'])
  if (name === 'random') { const pool = (opts.pool || [...REG.keys()]).filter((k) => REG.has(k)); name = pool[Math.floor(Math.random() * pool.length)]; }
  const fx = REG.get(name);
  if (!fromEl || !toEl || fromEl === toEl) throw new Error('memefx: need two different elements');
  settle(fromEl); settle(toEl);
  if (fromEl.hidden && !toEl.hidden) return { name, cut: true, already: true }; // a repeated click: already there
  if (!fx || opts.reducedMotion === true || (opts.reducedMotion !== false && prefersReducedMotion())) {
    cut(fromEl, toEl, opts);
    return { name, cut: true };
  }
  const ticket = { fromEl, toEl, opts, run: null, cancelled: false };
  busy.set(fromEl, ticket); busy.set(toEl, ticket);
  const release = () => { for (const el of [fromEl, toEl]) if (busy.get(el) === ticket) busy.delete(el); };

  // assets (textures) first; if they fail, go straight to the end state
  let ok = true;
  if (fx.preload) { try { ok = (await fx.preload()) !== false; } catch { ok = false; } }
  if (ticket.cancelled) return { name, cut: true, superseded: true };
  if (!ok || !fromEl.isConnected || !toEl.isConnected) { release(); cut(fromEl, toEl, opts); return { name, cut: true, reason: 'assets' }; }

  let stage = null, result = { name, cut: true, reason: 'error' };
  try {
    stage = makeStage(fromEl, toEl, { ...opts, back: fx.back !== false && opts.back !== false });
    const { pl, r } = makePlan(fx, stage, opts);
    fx.build(stage, pl, r);
    const { done, run } = runStage(stage);
    ticket.run = run;
    if (opts.sound !== false && !clock.manual) playSound(fx.sound, pl); // a sound error only means silence
    await done;
    result = { name, seed: pl.seed, total: pl.total };
  } catch (e) {
    console.error(`memefx: ${name} failed, cut to the end state`, e);
  } finally {
    // whatever happened above, nothing stays on the page
    if (ticket.run) ticket.run.finish();
    if (stage) stage.destroy(); else cut(fromEl, toEl, opts);
    release();
  }
  return result;
}

// For recordings: render the sound of a run (same seed = same sound) to a wav ArrayBuffer.
export async function renderSound(name, { seed, W = 960, H = 540, direction, lead = 0, tail = 0.6, ...opts } = {}) {
  const fx = REG.get(name);
  const r = rng(seed);
  const pl = fx.plan({ W, H, dir: direction || (fx.directions && fx.directions[0]) || 'left', r, opts });
  pl.seed = seed;
  if (!fx.sound) return null;
  return renderWav(fx.sound, pl, { lead, tail });
}

export default transition;
