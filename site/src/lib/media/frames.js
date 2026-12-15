// @ts-check
// Video frames for the upload plan: a private <video> (never added to the page) is seeked to each
// timestamp and drawn into a canvas, giving 512px-wide JPEGs. The video file never leaves the device.

/** @typedef {{ t: number, blob: Blob }} Frame */

export const abortErr = () => new DOMException('Cancelled', 'AbortError');

/**
 * Yields {t, blob} for each timestamp, in order.
 * @param {Blob} file
 * @param {number[]} times seconds
 * @param {{ width?: number, maxBytes?: number, signal?: AbortSignal }} [options]
 * @returns {AsyncGenerator<Frame>}
 */
export async function* frames(file, times, { width = 512, maxBytes = 400 * 1024, signal } = {}) {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
  try {
    await new Promise((res, rej) => {
      v.onloadeddata = res;
      v.onerror = () => rej(new Error("This browser can't decode the video for frame sampling."));
    });
    const w = Math.min(width, v.videoWidth), hgt = Math.max(2, Math.round((v.videoHeight / v.videoWidth) * w / 2) * 2);
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = hgt;
    const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', { alpha: false }));
    for (const t of times) {
      if (signal?.aborted) throw abortErr();
      await seek(v, Math.min(t, Math.max(0, v.duration - 0.05)));
      ctx.drawImage(v, 0, 0, w, hgt);
      let q = 0.82, blob;
      do { blob = await jpeg(canvas, q); q -= 0.15; } while (blob.size > maxBytes && q > 0.2);
      if (blob.size > maxBytes) throw new Error('A video frame came out too large to upload. Try a lower frame interval.');
      yield { t, blob };
    }
  } finally {
    v.removeAttribute('src'); v.load();
    URL.revokeObjectURL(url);
  }
}

/**
 * The server only accepts complete JPEGs (SOI ... EOI) that decode fully, so check the encoder really gave us one.
 * @param {HTMLCanvasElement} canvas @param {number} q
 * @returns {Promise<Blob>}
 */
async function jpeg(canvas, q) {
  /** @type {Blob | null} */
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', q));
  if (!blob || blob.type !== 'image/jpeg' || blob.size < 4) throw new Error("This browser couldn't encode a video frame as JPEG.");
  if (!isCompleteJpeg(new Uint8Array(await blob.slice(0, 2).arrayBuffer()), new Uint8Array(await blob.slice(-2).arrayBuffer())))
    throw new Error("A video frame didn't encode as a complete JPEG.");
  return blob;
}

/** SOI (FF D8) at the start and EOI (FF D9) at the end. @param {Uint8Array} head @param {Uint8Array} tail */
export const isCompleteJpeg = (head, tail) => head[0] === 0xff && head[1] === 0xd8 && tail[0] === 0xff && tail[1] === 0xd9;

/** @param {HTMLVideoElement} v @param {number} t @returns {Promise<void>} */
function seek(v, t) {
  return new Promise((res, rej) => {
    const done = () => { clearTimeout(timer); v.removeEventListener('seeked', done); res(); };
    const timer = setTimeout(() => { v.removeEventListener('seeked', done); rej(new Error(`Seeking to ${t.toFixed(1)}s timed out.`)); }, 15000);
    v.addEventListener('seeked', done);
    v.currentTime = t;
  });
}
