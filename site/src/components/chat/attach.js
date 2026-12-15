// @ts-check
// Keep a canvas laid over a <video> in sync with playback (preview mode, no rendering needed).
// Returns a stop function.

/**
 * @param {HTMLVideoElement} video
 * @param {HTMLCanvasElement} canvas
 * @param {import('./overlay.js').ChatOverlay} overlay
 * @returns {() => void}
 */
export function attachToVideo(video, canvas, overlay) {
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  let raf = 0;
  const size = () => {
    const w = video.videoWidth || 1920, h = video.videoHeight || 1080;
    const scale = Math.min(1, 1280 / Math.max(w, h)); // preview at <=1280px; export uses full size
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    overlay.resize(canvas.width, canvas.height, true);
  };
  const tick = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    overlay.draw(ctx, video.currentTime);
    raf = requestAnimationFrame(tick);
  };
  video.addEventListener('loadedmetadata', size);
  if (video.readyState >= 1) size();
  overlay.ready().then(() => canvas.width && overlay.resize(canvas.width, canvas.height, true));
  raf = requestAnimationFrame(tick);
  return () => { cancelAnimationFrame(raf); video.removeEventListener('loadedmetadata', size); };
}
