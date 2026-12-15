// @ts-check
// The preview that stays in view through all five steps: your video with the chat drawn over it by the chat
// lane's renderer. It redraws while playing and whenever the chat, the look or the time changes, never otherwise.

import { ChatOverlay } from '../components/chat/overlay.js';
import { $ } from './ui.js';

/** Preview canvases stay at or under 1280 px on the long side; exports draw at full size. */
const MAX = 1280;

/** @param {HTMLElement} root the preview block: a <video>, a <canvas> */
export function player(root) {
  const video = /** @type {HTMLVideoElement} */ ($('video', root));
  const canvas = /** @type {HTMLCanvasElement} */ ($('canvas', root));
  const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  /** @type {ChatOverlay | null} */ let ov = null;
  /** @type {any} */ let chat = null;
  /** @type {Record<string, any>} */ let look = {};
  let raf = 0;
  /** @type {Set<(t: number) => void>} */ const ticks = new Set();

  function size() {
    const w = video.videoWidth || 1280, hgt = video.videoHeight || 720, k = Math.min(1, MAX / Math.max(w, hgt));
    canvas.width = Math.round(w * k); canvas.height = Math.round(hgt * k);
    ov?.resize(canvas.width, canvas.height, true);
    kick();
  }
  function draw() {
    raf = 0;
    const t = video.currentTime || 0;
    g.clearRect(0, 0, canvas.width, canvas.height);
    ov?.draw(g, t);
    ticks.forEach((f) => f(t));
    if (!video.paused && !video.ended) raf = requestAnimationFrame(draw);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(draw); };
  function rebuild() {
    ov?.destroy();
    ov = chat ? new ChatOverlay(chat, look) : null;
    if (ov) { ov.resize(canvas.width || MAX, canvas.height || 720, true); ov.ready().then(kick); }
    kick();
  }
  for (const ev of ['play', 'pause', 'seeked', 'timeupdate', 'loadeddata']) video.addEventListener(ev, kick);
  video.addEventListener('loadedmetadata', size);
  if (video.readyState >= 1) size();

  return {
    video,
    get chat() { return chat; },
    /** @param {any} c */ setChat(c) { chat = c; rebuild(); },
    /** The whole look (an overlay settings object, as drawn). @param {Record<string, any>} o */
    setLook(o) { look = o; if (ov) { ov.setOverlay(o); kick(); } else rebuild(); },
    /** @param {string} src */ load(src) { video.src = src; video.load(); },
    /** @param {number} t */ seek(t) { if (Number.isFinite(t)) video.currentTime = Math.max(0, Math.min(t, (video.duration || t) - 0.05)); kick(); },
    play: () => video.play().catch(() => false),
    /** Starts playing at t, once the video can (muted if the browser won't autoplay sound). @param {number} t */
    startAt(t) {
      const go = () => { this.seek(t); video.play().catch(() => { video.muted = true; return video.play().catch(() => false); }); };
      if (video.readyState >= 1) go(); else video.addEventListener('loadedmetadata', go, { once: true });
    },
    pause: () => video.pause(),
    toggle() { if (video.paused) video.play().catch(() => {}); else video.pause(); },
    now: () => video.currentTime || 0,
    duration: () => video.duration || 0,
    /** Called with the time on every drawn frame. @param {(t: number) => void} f */
    on(f) { ticks.add(f); return () => ticks.delete(f); },
    redraw: kick,
  };
}

/** @typedef {ReturnType<typeof player>} Player */
