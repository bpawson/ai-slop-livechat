// @ts-check
// The sample clip with a chat drawn over it, for any page. The video is public/media/clip.mp4 (45 s, username
// blurred); the chats are the engine's real ones for the whole match (public/demo/chat.<crowd>.json), cut to
// the 45 s the clip covers. Draws only while the clip plays or when something changes.
//
//   const c = clip(rootEl);  await c.load('cynical');  c.on((t) => ...);

import { ChatOverlay } from '../chat/overlay.js';
import { holdStill } from '../block/still.js';
import { clipSpan, fitChat } from './span.js';

const W = 1280, H = 720;
/** Home's chat panel: a third of the frame, down the right. */
const PANEL = { width: 0.34, top: 0.18, bottom: 0.92, font_scale: 1.5, margin: 0.015 };

/** A crowd's chat for the clip's 45 seconds. @param {string} crowd @param {string} [variant] '', 'tiny', 'huge', 'es' */
async function crowdChat(crowd, variant = '') {
  const [{ start, len }, chat] = await Promise.all([clipSpan(), fetch(`/demo/chat.${crowd}${variant ? '.' + variant : ''}.json`).then((r) => r.json())]);
  return fitChat(chat, start, len);
}

/**
 * @param {HTMLElement} root   holds a <video>, a <canvas>, and optionally [data-play] and [data-time]
 * @param {{ skin?: string, overlay?: object, autoplay?: boolean }} [opts]
 */
export function clip(root, { skin = 'replay', overlay = {}, autoplay = true } = {}) {
  const video = /** @type {HTMLVideoElement} */ (root.querySelector('video'));
  const canvas = /** @type {HTMLCanvasElement} */ (root.querySelector('canvas'));
  const btn = /** @type {HTMLButtonElement | null} */ (root.querySelector('[data-play]'));
  const time = root.querySelector('[data-time]');
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  canvas.width = W; canvas.height = H;
  /** @type {ChatOverlay | null} */ let ov = null;
  /** @type {any} */ let chat = null;
  // on a phone the frame is a third as wide, so the chat gets a wider panel and bigger text to stay readable
  const small = root.clientWidth > 0 && root.clientWidth < 520 ? { width: 0.5, font_scale: 2.6 } : {};
  let look = { ...PANEL, ...small, ...overlay, skin }, raf = 0, wanted = autoplay && !holdStill(), loaded = false;
  let asked = 0; // the newest load() wins: a crowd picked a moment ago never replaces the one picked after it
  /** @type {Set<(t: number) => void>} */ const fns = new Set();

  function draw() {
    raf = 0;
    g.clearRect(0, 0, W, H);
    ov?.draw(g, video.currentTime || 0);
    if (time) time.textContent = `${Math.floor(video.currentTime || 0)}`.padStart(2, '0');
    fns.forEach((f) => f(video.currentTime || 0));
    if (!video.paused) raf = requestAnimationFrame(draw);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(draw); };
  function rebuild() {
    ov?.destroy();
    ov = chat ? new ChatOverlay(chat, look) : null;
    ov?.resize(W, H, true);
    ov?.ready().then(kick);
    kick();
  }
  function load() { if (!loaded) { loaded = true; video.preload = 'auto'; video.load(); } }
  const label = () => { if (btn) { btn.textContent = wanted ? 'pause' : 'play'; btn.setAttribute('aria-label', `${wanted ? 'Pause' : 'Play'} the clip`); } };
  const start = () => video.play().catch(() => { wanted = false; label(); });
  btn?.addEventListener('click', () => { wanted = video.paused; if (wanted) { load(); start(); } else video.pause(); label(); });
  for (const ev of ['play', 'pause', 'seeked', 'loadeddata']) video.addEventListener(ev, kick);
  const seen = new IntersectionObserver(([e]) => {
    if (e.isIntersecting && wanted) { load(); start(); } else if (!e.isIntersecting && !video.paused) video.pause();
  }, { rootMargin: '100px 0px' });
  seen.observe(root);
  label();

  return {
    video,
    /** the chat being drawn (already cut to the clip) */ get chat() { return chat; },
    /** @param {any} c */ setChat(c) { asked++; chat = c; rebuild(); },
    /** The crowd's chat on the clip. Resolves with it, or null if another load() was asked for while it came.
     *  @param {string} crowd @param {string} [variant] */
    async load(crowd, variant) {
      const mine = ++asked, got = await crowdChat(crowd, variant);
      if (mine !== asked) return null;
      chat = got; rebuild(); return chat;
    },
    /** @param {object} patch */ setLook(patch) { look = { ...look, ...patch }; rebuild(); },
    /** call after editing chat.messages in place */ redraw: rebuild,
    /** @param {(t: number) => void} f */ on(f) { fns.add(f); return () => fns.delete(f); },
    play() { wanted = true; load(); start(); label(); },
    /** @param {number} t */ seek(t) { load(); video.currentTime = t; kick(); },
    now: () => video.currentTime || 0,
    /** for good: pause, stop drawing, let go of the chat */
    stop() { seen.disconnect(); video.pause(); cancelAnimationFrame(raf); raf = 0; ov?.destroy(); ov = null; fns.clear(); },
  };
}
