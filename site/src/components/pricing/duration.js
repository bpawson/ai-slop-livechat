// @ts-check
// How long a video file is, read on this computer: the browser's own <video> reads the file's header from a
// blob: URL; formats it can't play (MKV, some MOV) go through mediabunny, which reads the container the same
// way Make does. Nothing is uploaded and nothing else is read.
import { loadMediabunny } from '../../lib/media/mediabunny.js';

/** @param {File} file @returns {Promise<number>} seconds */
function byElement(file) {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video'), url = URL.createObjectURL(file);
    const done = (/** @type {number} */ s) => { URL.revokeObjectURL(url); v.removeAttribute('src'); v.load(); if (s > 0 && Number.isFinite(s)) resolve(s); else reject(new Error('no length')); };
    v.preload = 'metadata';
    v.muted = true;
    v.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(v.duration)) return done(v.duration);
      // a recording without a length in its header (some WebM): seeking to the end makes the browser find it
      v.addEventListener('durationchange', () => { if (Number.isFinite(v.duration)) done(v.duration); }, { once: true });
      v.currentTime = 1e7;
    }, { once: true });
    v.addEventListener('error', () => done(NaN), { once: true });
    v.src = url;
  });
}

/** @param {File} file @returns {Promise<number>} */
async function byContainer(file) {
  const MB = await loadMediabunny();
  const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.FORMATS });
  const s = await input.computeDuration();
  if (!(s > 0)) throw new Error('no length');
  return s;
}

/** @param {File} file @returns {Promise<number>} seconds; rejects when it isn't a video either can read */
export const videoLength = (file) => byElement(file).catch(() => byContainer(file));
