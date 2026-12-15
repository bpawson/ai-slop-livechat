// @ts-check
// The block: sizes it to the window, holds the resting pose, and grinds the next face round. At rest the face in
// front has no transform at all (flat on the screen plane, so its text is as sharp as a flat page) and a strip of
// the top, with its two hollow cores, shows above it. nav.js decides where to go; this only moves concrete.
//
// The concrete is CSS first (photographs on DOM faces). When the device can take it, block3d.js hands over a real
// one (gl.js: WebGL, under the DOM faces) and the CSS concrete fades out: the same pose, every frame, drives both.

import { plan as cbPlan, sound as cbSound, preload } from '../../effects/memefx/fx/cinderblock.js';
import { playSound } from '../../effects/memefx/audio.js';
import { rng, clamp, lerp, easeInOut } from '../../effects/memefx/core.js';
import { SLOT_IN, PAGE, slotT, shadeFor, pose, blockT, blockM, project, f2 } from './motion.js';
import { reduced, holdStill } from './still.js';

/** 1.6 times the memefx default: about 1.9 s a turn, quick enough for a menu click. */
const SPEED = 1.6;
/** Less motion: how long the nudge takes and how far each face tips. */
const GENTLE_MS = 260, GENTLE_DEG = 9;
/** the same query as block.css's one-row bar */
const phone = () => matchMedia('(max-width: 900px), (max-height: 520px) and (max-width: 1180px)').matches;
/** @param {Element} el @param {string} s */
const shadeOf = (el, s = '.shade') => /** @type {HTMLElement} */ (el.querySelector(`:scope > ${s}`));

/** @param {ParentNode} root @param {boolean} on */
function holdVideos(root, on) {
  for (const v of root.querySelectorAll('video')) {
    if (on) v.pause();
    else if (v.hasAttribute('data-autoplay') && !holdStill()) v.play().catch(() => {});
  }
}

/**
 * @param {HTMLElement} stage  the fixed area under the bar
 */
export function createBlock(stage) {
  const block = /** @type {HTMLElement} */ (stage.querySelector('[data-block]'));
  const floor = /** @type {HTMLElement} */ (stage.querySelector('[data-floor]'));
  const deco = { top: /** @type {HTMLElement} */ (block.querySelector('[data-deco="top"]')), back: /** @type {HTMLElement} */ (block.querySelector('[data-deco="back"]')) };
  let front = /** @type {HTMLElement} */ (block.querySelector('[data-face]'));
  /** The block's size and place, and the stage's camera (its size, perspective and perspective origin). */
  let G = { W: 1200, H: 720, P: 1600, left: 0, top: 0, SW: 1200, SH: 800, ox: 600, oy: 0, rx: 20, ry: 20 };
  let moving = false, morph = 0;
  /** @type {import('./gl.js').Real | null} the real block, once it has taken over */
  let real = null;
  /** the block is as deep as it is wide, except with the bottom face in front, when it's as deep as it is high */
  const depth = (/** @type {HTMLElement} */ el) => el.dataset.side === 'bottom' ? G.H : G.W;

  function layout() {
    const vw = innerWidth, vh = innerHeight, ph = phone();
    const css = getComputedStyle(document.documentElement);
    const px = (/** @type {string} */ k, /** @type {number} */ d) => parseFloat(css.getPropertyValue(k)) || d;
    const barh = px('--barh', 56), topM = px('--top', 62);
    const W = Math.round(Math.min(vw - 2 * px('--gx', 40), 1280));
    // the links under the block get the room they actually take at this width (they wrap on narrow screens)
    document.documentElement.style.setProperty('--W', W + 'px');
    const foot = /** @type {HTMLElement | null} */ (stage.querySelector('.foot'));
    const botM = Math.max(px('--bot', 34), (foot?.offsetHeight || 0) + 14);
    const H = Math.round(Math.max(ph ? 220 : 360, vh - barh - topM - botM));
    const P = Math.round(clamp(W * 1.35, 820, 1800));
    const left = Math.round((vw - W) / 2), top = topM;
    const sliver = Math.min(ph ? 16 : 40, topM * 0.7);  // how much of the top shows at rest
    const ox = Math.round(vw / 2), oy = Math.round(top - sliver * (P + W) / W);
    G = { W, H, P, left, top, SW: stage.clientWidth || vw, SH: stage.clientHeight || vh - barh, ox, oy, rx: px('--rim-x', 20), ry: px('--rim-y', 20) };
    const root = document.documentElement.style;
    root.setProperty('--W', W + 'px'); root.setProperty('--H', H + 'px'); root.setProperty('--left', left + 'px');
    stage.style.perspective = P + 'px';
    stage.style.perspectiveOrigin = `${ox}px ${oy}px`;
    floor.style.top = (top + H - 28) + 'px';
    real?.size(G, depth(front));
    rest();
  }

  /** The resting pose: the face in front flat on the screen plane, the top showing its cores. */
  function rest() {
    block.style.transform = '';
    front.style.transform = '';
    shadeOf(front).style.opacity = '0';
    deco.back.classList.remove('on');
    deco.top.classList.add('on');
    deco.top.style.transform = slotT('top', depth(front), G);
    shadeOf(deco.top).style.opacity = '0';
    real?.draw(blockM(null, G), depth(front), PAGE.front);
  }

  /** Dust off the bottom front edge, where it is as it lands. @param {ReturnType<typeof pose>} q */
  function dust(q) {
    const { W, H } = G, r = Math.random, m = blockM(q, G);
    const [x0, y0] = project(m, [0, H, 0], G), [x1, y1] = project(m, [W, H, 0], G);
    for (let i = 0; i < 14; i++) {
      const big = i > 9, size = big ? 30 + r() * 30 : 2 + r() * 3.5;
      const d = document.createElement('i');
      d.className = big ? 'dust puff' : r() < 0.5 ? 'dust' : 'dust dark';
      d.style.width = d.style.height = size + 'px';
      stage.appendChild(d);
      const u = 0.04 + 0.92 * r(), x = x0 + (x1 - x0) * u, y = y0 + (y1 - y0) * u - 4, vx = (r() - 0.5) * 220, vy = -30 - r() * 90;
      const life = 500 + r() * 300, kf = [];
      for (let j = 0; j <= 6; j++) {
        const u = j / 6, tt = u * life / 1000;
        kf.push({ transform: `translate(${f2(x + vx * tt - size / 2)}px, ${f2(y + vy * tt + 450 * tt * tt * (big ? 0.15 : 1) - size / 2)}px) scale(${big ? f2(0.6 + u * 1.6) : 1})`,
          opacity: j === 0 ? 0 : f2((big ? 0.55 : 0.9) * (1 - u)) });
      }
      d.animate(kf, { duration: life, easing: 'linear' }).onfinish = () => d.remove();
    }
  }

  /**
   * Put `to` on the side turning in and grind it round to the front. Resolves with the face that was in front
   * (still in the DOM: the caller throws it out).
   * @param {HTMLElement} to @param {import('./motion.js').Kind} kind
   * @returns {Promise<HTMLElement>}
   */
  function turn(to, kind) {
    const from = front, fromD = depth(from), toD = depth(to);
    cancelAnimationFrame(morph); morph = 0;
    to.classList.add('on'); to.inert = true; from.inert = true;
    if (!to.querySelector(':scope > .shade')) to.append(Object.assign(document.createElement('i'), { className: 'shade' }));
    holdVideos(from, true); holdVideos(to, true);  // the picture holds while the block moves (keeps every frame cheap)
    front = to;
    const land = () => {
      from.classList.remove('on');
      to.inert = false;
      rest();
      holdVideos(to, false);
      return from;
    };
    if (reduced()) return gentle(from, to, kind).then(land);

    moving = true; stage.classList.add('turning');
    const slot = SLOT_IN[kind];
    const pl = cbPlan({ W: G.W, H: G.H, dir: kind === 'right' ? 'right' : 'left', r: rng(Math.floor(Math.random() * 1e9)), opts: { speed: SPEED } });
    const decoFace = kind === 'down' ? deco.back : deco.top, decoSlot = kind === 'down' ? 'back' : 'top';
    deco.top.classList.toggle('on', kind !== 'down');
    deco.back.classList.toggle('on', kind === 'down');
    const sh = { from: shadeOf(from), to: shadeOf(to), deco: shadeOf(decoFace) };
    to.style.transform = slotT(slot, fromD, G);
    playSound(cbSound, pl);
    return new Promise((resolve) => {
      let t0 = -1, landed = false;
      /** @param {number} now */
      const step = (now) => {
        if (t0 < 0) t0 = now;
        const t = now - t0;
        if (t >= pl.total) {
          moving = false; stage.classList.remove('turning');
          resolve(land());
          if (kind === 'down' && fromD !== toD) {      // the top settles back to the full depth
            const m0 = performance.now();
            /** @param {number} n */
            const settle = (n) => {
              const u = Math.min(1, (n - m0) / 260), D = lerp(fromD, toD, easeInOut(u));
              deco.top.style.transform = slotT('top', D, G);
              real?.draw(blockM(null, G), D, PAGE.front);
              morph = u < 1 ? requestAnimationFrame(settle) : 0;
            };
            deco.top.style.transform = slotT('top', fromD, G);
            real?.draw(blockM(null, G), fromD, PAGE.front);
            morph = requestAnimationFrame(settle);
          }
          return;
        }
        const q = pose(pl, t, kind, G, fromD);
        block.style.transform = blockT(q, G);
        to.style.transform = slotT(slot, q.D, G);
        decoFace.style.transform = slotT(decoSlot, q.D, G);
        sh.from.style.opacity = String(shadeFor('front', q.theta, q.phi + q.tilt));
        sh.to.style.opacity = String(shadeFor(slot, q.theta, q.phi + q.tilt));
        sh.deco.style.opacity = String(shadeFor(decoSlot, q.theta, q.phi + q.tilt));
        real?.draw(blockM(q, G), q.D, PAGE.front | PAGE[slot]);
        if (!landed && t >= pl.landAt) { landed = true; dust(q); }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }

  /**
   * Less motion: a quarter-second nudge instead of the grind. The old face tips a few degrees away and fades while
   * the new one tips in after it, both on the front, no shake, no dust (the grind still sounds, quicker).
   * @param {HTMLElement} from @param {HTMLElement} to @param {import('./motion.js').Kind} kind
   */
  function gentle(from, to, kind) {
    moving = true;
    const s = kind === 'left' || kind === 'up' ? 1 : -1, axis = kind === 'left' || kind === 'right' ? 'Y' : 'X';
    const tip = (/** @type {number} */ deg) => `perspective(${G.P}px) rotate${axis}(${axis === 'Y' ? -deg : deg}deg)`;
    const o = { duration: GENTLE_MS, easing: 'cubic-bezier(.3, .7, .3, 1)' };
    from.style.transformOrigin = to.style.transformOrigin = '50% 50%';
    const a = from.animate([{ transform: tip(0), opacity: 1 }, { transform: tip(s * GENTLE_DEG), opacity: 0 }], o);
    const b = to.animate([{ transform: tip(-s * GENTLE_DEG), opacity: 0 }, { transform: tip(0), opacity: 1 }], o);
    playSound(cbSound, cbPlan({ W: G.W, H: G.H, dir: kind === 'right' ? 'right' : 'left', r: rng(Math.floor(Math.random() * 1e9)), opts: { speed: 3 } }));
    return Promise.all([a.finished, b.finished]).catch(() => {}).then(() => {
      a.cancel(); b.cancel();
      from.style.transformOrigin = to.style.transformOrigin = '';
      moving = false;
    });
  }

  /**
   * The real block takes over: drawn at rest under the DOM faces first, then the CSS concrete fades off it. Lost
   * (the graphics chip reset, or anything else), the CSS concrete is back at once.
   * @param {import('./gl.js').Real} r
   */
  function attach(r) {
    real = r;
    stage.insertBefore(r.canvas, block);
    r.size(G, depth(front));
    rest();
    requestAnimationFrame(() => { if (real === r) stage.dataset.block = '3d'; });
  }
  function detach() {
    if (!real) return;
    real.destroy();
    real = null;
    delete stage.dataset.block;
  }

  preload();
  addEventListener('resize', () => { if (!moving) layout(); });
  layout();
  holdVideos(front, false);
  return { front: () => front, turn, turning: () => moving, layout, attach, detach };
}
