// @ts-check
// Mediabunny (WebCodecs demux / mux / convert), loaded only when a page first needs it, in two halves: reading
// (a video's tracks, length and sound samples: Make's probe, Pricing's length) and, on top of it, writing (the sound
// for the upload, the saved MP4s). Bundled from the pinned npm package (package.json), served from our own origin.

/** @typedef {typeof import('./mediabunny-parts.js')} Mediabunny */
/** @typedef {typeof import('./mediabunny-write.js')} MediabunnyWrite */

/** One lazy import, asked for again after a failure. @template T @param {() => Promise<T>} load @returns {() => Promise<T>} */
function once(load) {
  /** @type {Promise<T> | null} */ let p = null;
  return () => (p ||= load().catch((e) => { p = null; throw new Error(`Couldn't load the video toolkit (${e.message}). Check your connection.`); }));
}

/** The reading half. @type {() => Promise<Mediabunny>} */
export const loadMediabunny = once(() => import('./mediabunny-parts.js'));
/** Reading and writing. @type {() => Promise<MediabunnyWrite>} */
export const loadMediabunnyWrite = once(() => import('./mediabunny-write.js'));

/** @param {string} name */
const has = (name) => typeof (/** @type {any} */ (globalThis))[name] === 'function';
export const hasWebCodecs = () => has('VideoEncoder') && has('VideoFrame');
export const hasAudioCodecs = () => has('AudioDecoder') && has('AudioEncoder');
