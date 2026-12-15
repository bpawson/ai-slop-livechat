// @ts-check
// Saving videos, all in this browser (WebCodecs through mediabunny); nothing is uploaded. Four ways out:
//   withChat()  your video with the chat drawn into every frame, its sound copied (or re-encoded if it must be)
//   short()     an upright 9:16 clip: cropped or letterboxed, the chat in its upright spot, the caption on top
//   onGreen()   just the chat on pure green, steady 30 fps, to key over your edit (a Short on green too)
// Each returns { promise, cancel }. The chat is only ever drawn by the chat lane's ChatOverlay; green frames are
// filled with its GREEN and drawn with its greenOverlay() settings (src/components/chat/green.js).

import { ChatOverlay } from '../../components/chat/overlay.js';
import { GREEN, greenOverlay } from '../../components/chat/green.js';
import { hasWebCodecs, loadMediabunnyWrite as mb } from '../../lib/media/mediabunny.js';
import { paintVertical, drawHook, HOOK_FONT } from './vertical.js';
import { capSize } from './sizes.js';

/** @typedef {import('../../lib/media/mediabunny.js').MediabunnyWrite} MB */

/** @typedef {{ blob: Blob | null, savedToDisk: boolean, warnings: string[], width: number, height: number }} Saved */
/** @typedef {{ promise: Promise<Saved>, cancel: () => Promise<void> }} Job */

/** Can this browser save videos? -> { ok, why?, saveToDisk } */
export async function support() {
  if (!hasWebCodecs()) return { ok: false, why: 'Saving videos needs a recent Chrome or Edge on a computer.', saveToDisk: false };
  try {
    const MB = await mb();
    const codec = await MB.getFirstEncodableVideoCodec(new MB.Mp4OutputFormat().getSupportedVideoCodecs(), { width: 1280, height: 720 });
    if (!codec) return { ok: false, why: "This browser can't make video files. Use Chrome or Edge on a computer.", saveToDisk: false };
    return { ok: true, saveToDisk: typeof (/** @type {any} */ (globalThis)).showSaveFilePicker === 'function' };
  } catch (e) { return { ok: false, why: /** @type {Error} */ (e).message, saveToDisk: false }; }
}

/** Asks where to save (Chrome, Edge). Call it straight from the click, while the click still counts. @param {string} name */
export async function pickSaveFile(name) {
  const pick = /** @type {any} */ (globalThis).showSaveFilePicker;
  return typeof pick === 'function' ? pick({ suggestedName: name, types: [{ description: 'MP4 video', accept: { 'video/mp4': ['.mp4'] } }] }) : null;
}

/** @param {MB} MB @param {any} handle a file from pickSaveFile, or null to keep it in memory */
async function target(MB, handle) {
  if (handle) return { target: new MB.StreamTarget(await handle.createWritable(), { chunked: true }), fastStart: /** @type {false} */ (false), toDisk: true };
  return { target: new MB.BufferTarget(), fastStart: /** @type {'in-memory'} */ ('in-memory'), toDisk: false };
}

/** @param {MB} MB @param {number} W @param {number} H */
async function codecFor(MB, W, H) {
  const c = await MB.getFirstEncodableVideoCodec(new MB.Mp4OutputFormat().getSupportedVideoCodecs(), { width: W, height: H });
  if (!c) throw new Error(`This browser can't make ${W} x ${H} video. Pick a smaller size.`);
  return c;
}

/** The fonts a chat (and a caption) are drawn in, before frame 1. @param {ChatOverlay} ov @param {boolean} hook */
const fonts = (ov, hook) => Promise.all([ov.ready(), hook && globalThis.document?.fonts ? document.fonts.load(`900 60px ${HOOK_FONT}`).catch(() => {}) : null]);

/**
 * Re-encodes your file, painting every frame: setup(W0, H0) -> { W, H, paint(ctx, sample, t) }.
 * @param {{ file: Blob, range: { start: number, end: number } | null, maxFps: number, handle?: any, onProgress?: (p: number) => void,
 *   setup: (W0: number, H0: number) => Promise<{ W: number, H: number, paint: (ctx: OffscreenCanvasRenderingContext2D, sample: any, t: number) => void }> }} o
 * @returns {Job}
 */
function transcode({ file, range, maxFps, handle, onProgress, setup }) {
  /** @type {any} */ let conv = null;
  let cancelled = false;
  const promise = (async () => {
    const MB = await mb();
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.FORMATS });
    const vt = await input.getPrimaryVideoTrack();
    if (!vt) throw new Error('There is no video in this file.');
    if (!(await vt.canDecode())) throw new Error("This browser can't read this video's format. Try Chrome or Edge, or an H.264 MP4.");
    const W0 = await vt.getDisplayWidth(), H0 = await vt.getDisplayHeight();
    const { W, H, paint } = await setup(W0, H0);
    const codec = await codecFor(MB, W, H);
    /** @type {number | undefined} */ let frameRate;
    try { if ((await vt.computePacketStats(120)).averagePacketRate > maxFps + 0.5) frameRate = maxFps; } catch { /* unknown rate: keep the file's timing */ }
    const canvas = new OffscreenCanvas(W, H);
    const ctx = /** @type {OffscreenCanvasRenderingContext2D} */ (canvas.getContext('2d', { alpha: false }));
    const t0 = range?.start || 0;
    /** @type {number | null} */ let base = null; // frame times may count from the part's start; found on frame 1
    const out = await target(MB, handle);
    const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: out.fastStart }), target: out.target });
    conv = await MB.Conversion.init({
      input, output, tracks: 'primary', showWarnings: false,
      video: { codec, bitrate: MB.QUALITY_HIGH, forceTranscode: true, frameRate, processedWidth: W, processedHeight: H,
        process: (sample) => { if (base === null) base = sample.timestamp < t0 - 0.5 ? t0 : 0; paint(ctx, sample, sample.timestamp + base); return canvas; } },
      audio: {}, // copied where the container allows, re-encoded where it doesn't
      trim: range ? { start: range.start, end: range.end } : undefined,
    });
    if (!conv.isValid) throw new Error(`Can't save this file: ${conv.discardedTracks.map((/** @type {any} */ d) => `${d.track.type} ${d.reason}`).join(', ')}`);
    const warnings = conv.discardedTracks.filter((/** @type {any} */ d) => d.track.type === 'audio').map(() => "This browser couldn't keep the sound, so the video is silent.");
    conv.onProgress = (/** @type {number} */ p) => onProgress?.(p);
    if (cancelled) await conv.cancel();
    await conv.execute();
    input.dispose?.();
    return { blob: out.toDisk ? null : new Blob([/** @type {any} */ (out.target).buffer], { type: 'video/mp4' }), savedToDisk: out.toDisk, warnings, width: W, height: H };
  })();
  return { promise, cancel: async () => { cancelled = true; if (conv) await conv.cancel(); } };
}

/**
 * Your video with the chat on it.
 * @param {{ file: Blob, chat: any, overlay: Record<string, any>, cap: number, maxFps: number, range: { start: number, end: number } | null, handle?: any, onProgress?: (p: number) => void }} o
 */
export function withChat({ file, chat, overlay, cap, maxFps, range, handle, onProgress }) {
  return transcode({ file, range, maxFps, handle, onProgress, async setup(W0, H0) {
    const { width: W, height: H } = capSize(W0, H0, cap);
    const ov = new ChatOverlay(chat, overlay);
    ov.resize(W, H);
    await fonts(ov, false);
    return { W, H, paint: (ctx, sample, t) => { sample.draw(ctx, 0, 0, W, H); ov.draw(ctx, t); } };
  } });
}

/**
 * An upright Short of your video.
 * @param {{ file: Blob, chat: any, overlay: Record<string, any>, size: { width: number, height: number }, maxFps: number, range: { start: number, end: number },
 *   fit: string, cropX: number, hook: string, onProgress?: (p: number) => void }} o
 */
export function short({ file, chat, overlay, size, maxFps, range, fit, cropX, hook, onProgress }) {
  return transcode({ file, range, maxFps, onProgress, async setup(W0, H0) {
    const { width: W, height: H } = size;
    const ov = new ChatOverlay(chat, overlay);
    ov.resize(W, H);
    await fonts(ov, !!hook);
    return { W, H, paint: (ctx, sample, t) => {
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
      paintVertical(ctx, W, H, W0, H0, (...a) => sample.draw(ctx, ...a), { fit, cropX, hook }, ov, t);
    } };
  } });
}

/**
 * Just the chat on green, 30 frames a second, for [range.start, range.end). hook: a Short's caption, drawn on top.
 * @param {{ chat: any, overlay: Record<string, any>, solid: boolean, width: number, height: number, range: { start: number, end: number },
 *   hook?: string, handle?: any, onProgress?: (p: number) => void }} o
 * @returns {Job}
 */
export function onGreen({ chat, overlay, solid, width: W, height: H, range, hook = '', handle, onProgress }) {
  const fps = 30;
  let cancelled = false;
  const promise = (async () => {
    const MB = await mb();
    const codec = await codecFor(MB, W, H);
    const ov = new ChatOverlay(chat, greenOverlay(overlay, { solid }));
    ov.resize(W, H);
    await fonts(ov, !!hook);
    const canvas = new OffscreenCanvas(W, H);
    const ctx = /** @type {OffscreenCanvasRenderingContext2D} */ (canvas.getContext('2d', { alpha: false }));
    const out = await target(MB, handle);
    const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: out.fastStart }), target: out.target });
    const src = new MB.CanvasSource(canvas, { codec, bitrate: MB.QUALITY_HIGH, keyFrameInterval: 2 });
    output.addVideoTrack(src, { frameRate: fps });
    await output.start();
    const n = Math.max(1, Math.round((range.end - range.start) * fps));
    for (let i = 0; i < n; i++) {
      if (cancelled) { await output.cancel(); throw new DOMException('Cancelled', 'AbortError'); }
      ctx.fillStyle = GREEN; ctx.fillRect(0, 0, W, H);
      ov.draw(ctx, range.start + i / fps);
      if (hook) drawHook(ctx, W, H, hook);
      await src.add(i / fps, 1 / fps);
      if (i % 15 === 0) onProgress?.(i / n);
    }
    src.close();
    await output.finalize();
    onProgress?.(1);
    return { blob: out.toDisk ? null : new Blob([/** @type {any} */ (out.target).buffer], { type: 'video/mp4' }), savedToDisk: out.toDisk, warnings: [], width: W, height: H };
  })();
  return { promise, cancel: async () => { cancelled = true; } };
}

/** Was this a cancel, not a failure? @param {any} e */
export const wasCancelled = (e) => e?.name === 'AbortError' || e?.name === 'ConversionCanceledError' || /cancel/i.test(e?.message || '');
