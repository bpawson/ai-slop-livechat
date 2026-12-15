// @ts-check
// Our clip: 45 seconds of a Fortnite match (public/media/clip.mp4, username blurred) cut from a 5-minute
// recording whose real engine chats are the demo fixtures (public/demo/chat.<crowd>.json). Before you write your
// own chat, the preview shows the picked crowd's chat for this clip, cut to its 45 seconds.

import { demoChatFile } from '../lib/demo/fixtures.js';
import { clipSpan, fitChat } from '../components/clip/span.js';

export { clipSpan, fitChat };

export const CLIP_URL = '/media/clip.mp4';
export const CLIP_NAME = 'sample-fortnite-clip.mp4';
export const CLIP_POSTER = '/media/poster.jpg';

/** @type {Map<string, Promise<any>>} */
const cache = new Map();
let story = /** @type {Promise<any> | null} */ (null);

/**
 * The crowd's chat for our clip; a variant answers How many and Language where the fixtures have one.
 * @param {string} crowd @param {Record<string, any>} room
 */
export async function sampleChat(crowd, room) {
  const key = demoChatFile(crowd, room);
  if (!cache.has(key)) cache.set(key, fetch(`/demo/chat.${key}.json`).then((r) => { if (!r.ok) throw new Error('The sample chat is missing.'); return r.json(); }));
  story ||= fetch('/demo/analysis.json').then((r) => (r.ok ? r.json() : null)).then((a) => a?.chat_story || null).catch(() => null);
  const [chat, st, { start, len }] = await Promise.all([cache.get(key), story, clipSpan()]);
  return fitChat({ ...chat, story: chat.story || st || undefined }, start, len);
}

/** The clip as a File, so writing a chat for it runs the real extraction and upload. */
export async function clipFile() {
  const r = await fetch(CLIP_URL);
  if (!r.ok) throw new Error("Couldn't load our clip.");
  return new File([await r.blob()], CLIP_NAME, { type: 'video/mp4' });
}
