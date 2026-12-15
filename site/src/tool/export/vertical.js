// @ts-check
// Painting one upright 9:16 frame for a Short: the wide video cropped (or letterboxed over a darkened copy of
// itself), the chat in its upright spot, and the caption along the top. Used by the step 5 cards' previews and by
// the export, so what you see on a card is what gets saved (v1 export.js).

import { PORTRAIT_OVERLAY } from '../../components/chat/skins.js';

/** Where the chat sits in an upright frame (fractions of it); "middle" is the engine's own upright spot. */
export const SHORT_CHAT = Object.freeze({
  middle: { ...PORTRAIT_OVERLAY },
  low: { ...PORTRAIT_OVERLAY, top: 0.6, bottom: 0.88 },
  high: { ...PORTRAIT_OVERLAY, top: 0.22, bottom: 0.5 },
});
export const HOOK_FONT = '"Arial Black", Arial, "Liberation Sans", sans-serif';

/** Your look, in the upright spot. @param {Record<string, any>} overlay @param {string} [place] */
export function shortOverlay(overlay, place = 'middle') {
  return { ...overlay, ...(SHORT_CHAT[/** @type {keyof typeof SHORT_CHAT} */ (place)] || SHORT_CHAT.middle), layout: 'portrait' };
}

/**
 * The 9:16 window inside a wide frame: as wide as fits, slid left or right by cropX (0 left, 1 right).
 * @param {number} W @param {number} H the upright frame @param {number} srcW @param {number} srcH @param {number} [cropX]
 */
export function cropWindow(W, H, srcW, srcH, cropX = 0.5) {
  let cw = srcW, ch = srcH;
  if (srcW / srcH > W / H) cw = (srcH * W) / H; else ch = (srcW * H) / W;
  return { sx: (srcW - cw) * Math.min(1, Math.max(0, cropX)), sy: (srcH - ch) / 2, cw, ch };
}

/**
 * Paints one upright frame. draw(sx, sy, sw, sh, dx, dy, dw, dh) draws part of the source (a <video> for the
 * preview, a decoded frame for the export).
 * @param {CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D} ctx @param {number} W @param {number} H
 * @param {number} srcW @param {number} srcH @param {(...a: number[]) => void} draw
 * @param {{ fit?: string, cropX?: number, hook?: string }} opts @param {{ draw: (ctx: any, t: number) => void } | null} ov @param {number} t
 */
export function paintVertical(ctx, W, H, srcW, srcH, draw, opts, ov, t) {
  const { sx, sy, cw, ch } = cropWindow(W, H, srcW, srcH, opts.cropX ?? 0.5);
  if (opts.fit === 'letterbox') {
    ctx.save();
    ctx.filter = `blur(${Math.round(W / 40)}px) brightness(0.45)`;
    draw(sx, sy, cw, ch, -W * 0.05, -H * 0.05, W * 1.1, H * 1.1);
    ctx.restore();
    draw(0, 0, srcW, srcH, 0, Math.round(H * (opts.hook ? 0.17 : 0.12)), W, Math.round((W * srcH) / srcW));
  } else {
    draw(sx, sy, cw, ch, 0, 0, W, H);
  }
  ov?.draw(ctx, t);
  if (opts.hook) drawHook(ctx, W, H, opts.hook);
}

/** Splits text into lines no wider than maxW. @param {{ measureText: (s: string) => { width: number } }} ctx @param {string} text @param {number} maxW */
export function wrap(ctx, text, maxW) {
  const out = [];
  let cur = '';
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(next).width <= maxW || !cur) cur = next; else { out.push(cur); cur = w; }
  }
  if (cur) out.push(cur);
  return out;
}

/** The caption: white capitals with a black edge, shrunk until it fits three lines. @param {any} ctx @param {number} W @param {number} H @param {string} text */
export function drawHook(ctx, W, H, text) {
  text = String(text || '').trim().slice(0, 90);
  if (!text) return;
  let size = Math.round(W * 0.072), lines;
  for (;;) {
    ctx.font = `900 ${size}px ${HOOK_FONT}`;
    lines = wrap(ctx, text.toUpperCase(), W * 0.88);
    if (lines.length <= 3 || size < W * 0.04) break;
    size = Math.round(size * 0.88);
  }
  const lh = size * 1.18, y0 = H * 0.045 + size * 0.55;
  ctx.save();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(4, size * 0.2); ctx.strokeStyle = '#000'; ctx.fillStyle = '#fff';
  lines.slice(0, 3).forEach((ln, i) => { ctx.strokeText(ln, W / 2, y0 + i * lh); ctx.fillText(ln, W / 2, y0 + i * lh); });
  ctx.restore();
}
