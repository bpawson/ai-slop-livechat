// @ts-check
// Mounts every [data-chat-overlay] block on the page: it fetches the block's chat.json, optionally cuts
// it to a window of the source video (data-offset / data-length, for a clip taken from a longer video),
// and keeps the chat drawn over the block's <video>. Used by ChatOverlay.astro; any page script can call
// mountChatOverlay on its own element too.

import { ChatOverlay } from './overlay.js';
import { attachToVideo } from './attach.js';

/**
 * Cuts a chat to [offset, offset + length) of its video and shifts it to start at 0.
 * @template {{ messages: { t: number }[], pinned?: { t_start: number, t_end: number }[] }} C
 * @param {C} chat @param {number} offset @param {number} [length]
 * @returns {C}
 */
export function clipChat(chat, offset, length = Infinity) {
  if (!offset && length === Infinity) return chat;
  /** @param {number} t */
  const inside = (t) => t >= offset && t < offset + length;
  return {
    ...chat,
    messages: chat.messages.filter((m) => inside(m.t)).map((m) => ({ ...m, t: m.t - offset })),
    pinned: (chat.pinned || []).filter((p) => p.t_end > offset && p.t_start < offset + length)
      .map((p) => ({ ...p, t_start: Math.max(0, p.t_start - offset), t_end: p.t_end - offset })),
  };
}

/**
 * @param {HTMLElement} root  holds a <video>, a <canvas> and data-chat (plus optional data-skin, data-side,
 *                            data-offset, data-length)
 * @returns {Promise<{ overlay: ChatOverlay, stop: () => void }>}
 */
export async function mountChatOverlay(root) {
  const video = /** @type {HTMLVideoElement} */ (root.querySelector('video'));
  const canvas = /** @type {HTMLCanvasElement} */ (root.querySelector('canvas'));
  const { chat: url = '', skin, side, offset = '0', length } = root.dataset;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Couldn't load the chat (${res.status}).`);
  const chat = clipChat(await res.json(), +offset, length ? +length : Infinity);
  const overlay = new ChatOverlay(chat, { ...(skin ? { skin } : {}), ...(side ? { side } : {}) });
  const detach = attachToVideo(video, canvas, overlay);
  root.dataset.mounted = '';
  return { overlay, stop: () => { detach(); overlay.destroy(); } };
}

/** Mounts every block on the page that isn't mounted yet. */
export function mountAll() {
  for (const el of document.querySelectorAll('[data-chat-overlay]:not([data-mounted])')) {
    mountChatOverlay(/** @type {HTMLElement} */ (el)).catch((e) => console.error('chat overlay:', e));
  }
}
