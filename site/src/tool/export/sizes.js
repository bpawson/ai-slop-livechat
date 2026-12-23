// @ts-check
// The numbers behind step 5, with no DOM and no video toolkit, so they're unit-tested on their own: what the plan
// allows, the sizes on offer for this video, the part to save, and the file names (v1 export.js and app.js).

/** "1080p60" -> { short: 1080, fps: 60 }; anything else is Free's 720p30. @param {string | undefined} s */
export function parseGate(s) {
  const m = /^(\d+)p(\d+)$/.exec(s || '');
  return m ? { short: +m[1], fps: +m[2] } : { short: 720, fps: 30 };
}

/** Fits (w, h) so the short side is at most cap, in even numbers (encoders want them). @param {number} w @param {number} h @param {number} cap */
export function capSize(w, h, cap) {
  const s = Math.min(1, cap / Math.min(w, h));
  const even = (/** @type {number} */ x) => Math.max(2, Math.round(x / 2) * 2);
  return { width: even(w * s), height: even(h * s) };
}

/** A Short's frame: 1080 x 1920, or 720 x 1280 on a plan that stops at 720p. @param {number} short */
export const shortSize = (short) => (short >= 1080 ? { width: 1080, height: 1920 } : { width: 720, height: 1280 });

import { LOCKED } from '../words.js';

/**
 * The Size choices for a video: its own size, then the usual steps below it, each locked past the plan's cap.
 * @param {number} srcW @param {number} srcH @param {{ short: number }} gate
 * @returns {{ value: string, label: string, disabled: boolean }[]}
 */
export function sizeOptions(srcW, srcH, gate) {
  const srcShort = Math.min(srcW, srcH);
  const lock = (/** @type {number} */ r) => (r > gate.short ? ` (${LOCKED})` : '');
  return [
    { value: 'source', label: `As recorded, ${srcW} x ${srcH}${lock(srcShort)}`, disabled: srcShort > gate.short },
    ...[2160, 1440, 1080, 720, 480].filter((r) => r < srcShort || (r === 480 && srcShort !== 480))
      .map((r) => ({ value: String(r), label: `${r}p${lock(r)}`, disabled: r > gate.short })),
  ];
}

/** The short side a Size choice means, inside the plan. @param {string} value @param {number} srcW @param {number} srcH @param {{ short: number }} gate */
export const shortSide = (value, srcW, srcH, gate) => Math.min(gate.short, value === 'source' ? Math.min(srcW, srcH) : +value || 720);

/**
 * The part to save, or what's wrong with it (and which field).
 * @param {{ part: boolean, from: string, to: string, duration: number }} o
 * @returns {{ range: { start: number, end: number } } | { error: string, field: 'from' | 'to' }}
 */
export function checkRange({ part, from, to, duration }) {
  if (!part) return { range: { start: 0, end: duration } };
  const s = +from, e = +to;
  if (from.trim() === '' || !Number.isFinite(s)) return { error: 'Say where the part starts, in seconds.', field: 'from' };
  if (to.trim() === '' || !Number.isFinite(e)) return { error: 'Say where the part ends, in seconds.', field: 'to' };
  if (s < 0) return { error: "The start can't be before 0.", field: 'from' };
  if (duration && s >= duration) return { error: `The start has to be before the end of the video (${duration.toFixed(1)} s).`, field: 'from' };
  if (!(e > s + 0.2)) return { error: 'The end has to come after the start.', field: 'to' };
  return { range: { start: Math.max(0, s), end: Math.min(duration || Infinity, e) } };
}

/** 125.4 -> "2m05s", for file names. @param {number} t */
const stamp = (t) => `${Math.floor(t / 60)}m${String(Math.floor(t % 60)).padStart(2, '0')}s`;

/**
 * my-video.aisloplivechat.brainrot.mp4, ...greenscreen.mp4, ...short-0m16s.mp4, ...chat.json
 * @param {string} base @param {string} crowd @param {'mp4' | 'green' | 'short' | 'short-green' | 'json'} kind @param {number} [start]
 */
export function fileName(base, crowd, kind, start = 0) {
  const stem = `${base || 'video'}.aisloplivechat.${crowd || 'chat'}`;
  if (kind === 'json') return `${stem}.chat.json`;
  if (kind === 'green') return `${stem}.greenscreen.mp4`;
  if (kind === 'short') return `${stem}.short-${stamp(start)}.mp4`;
  if (kind === 'short-green') return `${stem}.short-${stamp(start)}.greenscreen.mp4`;
  return `${stem}.mp4`;
}

/** Exports longer than this go straight to a file on disk where the browser can (Chrome, Edge). */
export const TO_DISK_S = 150;

/** The chat as a file: every line with its time, and the label that says it's AI. @param {any} chat */
export const chatFile = (chat) => new Blob([JSON.stringify({ ...chat, ai_label: 'AI SLOP LIVECHAT' }, null, 1)], { type: 'application/json' });
