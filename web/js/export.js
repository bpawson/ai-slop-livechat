// Client-side export with WebCodecs + Mediabunny. Nothing is uploaded.
//  burnedIn(): original video + overlay drawn into every frame, original audio copied (or re-encoded if needed).
//  vertical(): a 9:16 Short: the landscape video cropped (or letterboxed), portrait chat, optional hook caption.
//  greenScreen(): #00FF00 background with only the chat panel, constant fps, for keying in an editor / OBS.
// Overlays go through ChatOverlay (pins and the creator's 🎥 lines are drawn by it too).
import { ChatOverlay, PORTRAIT_OVERLAY } from "./chat-overlay.js";
import { loadMediabunny, hasWebCodecs } from "./mb.js";

export const GREEN = "#00FF00";

export async function support() {
  if (!hasWebCodecs()) return { ok: false, why: "Exporting needs WebCodecs. Use a recent Chrome or Edge on desktop." };
  try {
    const MB = await loadMediabunny();
    const codecs = new MB.Mp4OutputFormat().getSupportedVideoCodecs();
    const codec = await MB.getFirstEncodableVideoCodec(codecs, { width: 1280, height: 720 });
    if (!codec) return { ok: false, why: "This browser can't encode video. Use Chrome or Edge on desktop." };
    return { ok: true, codec, saveToDisk: typeof window.showSaveFilePicker === "function" };
  } catch (e) { return { ok: false, why: e.message }; }
}

// "1080p60" -> {short: 1080, fps: 60}
export function parseGate(s) {
  const m = /^(\d+)p(\d+)$/.exec(s || "");
  return m ? { short: +m[1], fps: +m[2] } : { short: 720, fps: 30 };
}

// Fit (w,h) so the short side is <= cap; keep even numbers for the encoder.
export function capSize(w, h, cap) {
  const s = Math.min(1, cap / Math.min(w, h));
  const even = (x) => Math.max(2, Math.round(x / 2) * 2);
  return { width: even(w * s), height: even(h * s) };
}

// A Short's frame size for a plan: 1080x1920, or 720x1280 when the plan caps exports at 720p.
export function shortSize(gateShort) {
  return gateShort >= 1080 ? { width: 1080, height: 1920 } : { width: 720, height: 1280 };
}

async function makeTarget(MB, handle) {
  if (handle) {
    const writable = await handle.createWritable();
    return { target: new MB.StreamTarget(writable, { chunked: true }), fastStart: false, toDisk: true };
  }
  return { target: new MB.BufferTarget(), fastStart: "in-memory", toDisk: false };
}

// Shared re-encode of the source file: setup(W0, H0) -> {W, H, paint(ctx, sample, t)}; returns {promise, cancel}.
function transcode({ file, range, maxFps, handle, onProgress, setup }) {
  let conv = null, cancelled = false;
  const promise = (async () => {
    const MB = await loadMediabunny();
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
    const vt = await input.getPrimaryVideoTrack();
    if (!vt) throw new Error("No video track found in this file.");
    if (!(await vt.canDecode())) throw new Error("This browser can't decode this video's codec. Try Chrome/Edge, or an H.264 MP4.");
    const W0 = await vt.getDisplayWidth(), H0 = await vt.getDisplayHeight();
    const { W, H, paint } = await setup(W0, H0);
    const codec = await MB.getFirstEncodableVideoCodec(new MB.Mp4OutputFormat().getSupportedVideoCodecs(), { width: W, height: H });
    if (!codec) throw new Error(`This browser can't encode ${W}x${H} video. Pick a lower resolution, or use Chrome/Edge.`);
    let frameRate;
    try {
      const stats = await vt.computePacketStats(120);
      if (stats.averagePacketRate > maxFps + 0.5) frameRate = maxFps;
    } catch { /* unknown rate: keep source timing */ }
    const canvas = new OffscreenCanvas(W, H);
    const ctx = canvas.getContext("2d", { alpha: false });
    const t0 = range?.start || 0;
    let tsBase = null; // sample timestamps may be relative to the trim start; detect once
    const { target, fastStart, toDisk } = await makeTarget(MB, handle);
    const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart }), target });
    conv = await MB.Conversion.init({
      input, output, tracks: "primary", showWarnings: false,
      video: {
        codec, bitrate: MB.QUALITY_HIGH, forceTranscode: true, frameRate, processedWidth: W, processedHeight: H,
        process: (sample) => {
          if (tsBase === null) tsBase = sample.timestamp < t0 - 0.5 ? t0 : 0;
          paint(ctx, sample, sample.timestamp + tsBase);
          return canvas;
        },
      },
      audio: {}, // copy when the container allows it, otherwise re-encode
      trim: range ? { start: range.start, end: range.end } : undefined,
    });
    if (!conv.isValid) throw new Error("Can't export this file: " + conv.discardedTracks.map((d) => `${d.track.type} ${d.reason}`).join(", "));
    const warnings = conv.discardedTracks.filter((d) => d.track.type === "audio").map(() => "The audio track couldn't be kept in this browser, so the export is silent.");
    conv.onProgress = (p) => onProgress?.(p);
    if (cancelled) await conv.cancel();
    await conv.execute();
    input.dispose?.();
    return { blob: toDisk ? null : new Blob([target.buffer], { type: "video/mp4" }), savedToDisk: toDisk, warnings, width: W, height: H, codec };
  })();
  return { promise, cancel: async () => { cancelled = true; if (conv) await conv.cancel(); } };
}

export function burnedIn({ file, chat, overlay, cap, maxFps, range, handle, onProgress }) {
  return transcode({ file, range, maxFps, handle, onProgress, setup: async (W0, H0) => {
    const { width: W, height: H } = capSize(W0, H0, cap);
    const ov = new ChatOverlay(chat, overlay);
    ov.resize(W, H);
    await ov.ready(); // the skin's webfonts, so frame 1 isn't drawn in a fallback font
    return { W, H, paint: (ctx, sample, t) => { sample.draw(ctx, 0, 0, W, H); ov.draw(ctx, t); } };
  } });
}

// ---------------------------------------------------------------- vertical (Shorts)
// Chat placements for a 9:16 frame (fractions); "middle" is the engine's portrait default.
export const SHORT_CHAT = {
  middle: { ...PORTRAIT_OVERLAY },
  low: { ...PORTRAIT_OVERLAY, top: 0.6, bottom: 0.88 },
  high: { ...PORTRAIT_OVERLAY, top: 0.22, bottom: 0.5 },
};
export const HOOK_FONT = '"Dela Gothic One", "Arial Black", Impact, sans-serif';

/** The overlay settings a Short uses: your look (skin, colours, fonts), portrait placement. */
export function shortOverlay(overlay, place = "middle") {
  return { ...overlay, ...(SHORT_CHAT[place] || SHORT_CHAT.middle), layout: "portrait" };
}

/**
 * Paint one vertical frame. draw(sx, sy, sw, sh, dx, dy, dw, dh) draws the source sub-rectangle (a <video> in the
 * preview, a Mediabunny VideoSample in the export). opts: {fit: "crop"|"letterbox", cropX: 0..1, hook}.
 */
export function paintVertical(ctx, W, H, srcW, srcH, draw, opts, ov, t) {
  const fit = opts.fit || "crop";
  // the 9:16 window inside the source
  let cw = srcW, ch = srcH;
  if (srcW / srcH > W / H) cw = srcH * W / H; else ch = srcW * H / W;
  const sx = (srcW - cw) * Math.min(1, Math.max(0, opts.cropX ?? 0.5)), sy = (srcH - ch) / 2;
  if (fit === "letterbox") {
    // blurred, darkened fill behind the whole landscape frame
    ctx.save();
    ctx.filter = `blur(${Math.round(W / 40)}px) brightness(0.45)`;
    draw(sx, sy, cw, ch, -W * 0.05, -H * 0.05, W * 1.1, H * 1.1);
    ctx.restore();
    const fh = Math.round(W * srcH / srcW);
    const y = Math.round(H * (opts.hook ? 0.17 : 0.12));
    draw(0, 0, srcW, srcH, 0, y, W, fh);
  } else {
    draw(sx, sy, cw, ch, 0, 0, W, H);
  }
  ov?.draw(ctx, t);
  if (opts.hook) drawHook(ctx, W, H, opts.hook);
}

export function drawHook(ctx, W, H, text) {
  text = String(text).trim().slice(0, 90);
  if (!text) return;
  let size = Math.round(W * 0.072);
  const maxW = W * 0.88;
  let lines;
  for (;;) { // shrink until it fits in 3 lines
    ctx.font = `400 ${size}px ${HOOK_FONT}`;
    lines = wrap(ctx, text.toUpperCase(), maxW);
    if (lines.length <= 3 || size < W * 0.04) break;
    size = Math.round(size * 0.88);
  }
  lines = lines.slice(0, 3);
  const lh = size * 1.18, y0 = H * 0.045 + size * 0.55;
  ctx.save();
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(4, size * 0.2); ctx.strokeStyle = "#000";
  ctx.fillStyle = "#fff";
  lines.forEach((ln, i) => { ctx.strokeText(ln, W / 2, y0 + i * lh); ctx.fillText(ln, W / 2, y0 + i * lh); });
  ctx.restore();
}

function wrap(ctx, text, maxW) {
  const words = text.split(/\s+/), out = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(next).width <= maxW || !cur) cur = next; else { out.push(cur); cur = w; }
  }
  if (cur) out.push(cur);
  return out;
}

async function hookFont() {
  if (typeof document === "undefined" || !document.fonts) return;
  await document.fonts.load(`400 60px ${HOOK_FONT}`).catch(() => {});
}

export function vertical({ file, chat, overlay, size, maxFps, range, fit, cropX, hook, handle, onProgress }) {
  return transcode({ file, range, maxFps, handle, onProgress, setup: async (W0, H0) => {
    const { width: W, height: H } = size;
    const ov = new ChatOverlay(chat, overlay);
    ov.resize(W, H);
    await Promise.all([ov.ready(), hookFont()]);
    return { W, H, paint: (ctx, sample, t) => {
      ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H);
      paintVertical(ctx, W, H, W0, H0, (...a) => sample.draw(ctx, ...a), { fit, cropX, hook }, ov, t);
    } };
  } });
}

// ---------------------------------------------------------------- green screen
// paintExtra(ctx, W, H): optional extra layer (e.g. a Short's hook caption) drawn after the chat.
export function greenScreen({ chat, overlay, width, height, fps = 30, range, handle, onProgress, paintExtra }) {
  let cancelled = false, output = null;
  const promise = (async () => {
    const MB = await loadMediabunny();
    const W = width, H = height;
    const codec = await MB.getFirstEncodableVideoCodec(new MB.Mp4OutputFormat().getSupportedVideoCodecs(), { width: W, height: H });
    if (!codec) throw new Error(`This browser can't encode ${W}x${H} video. Pick a lower resolution, or use Chrome/Edge.`);
    const ov = new ChatOverlay(chat, overlay);
    ov.resize(W, H);
    await Promise.all([ov.ready(), paintExtra ? hookFont() : null]); // webfonts, so frame 1 isn't a fallback font
    const canvas = new OffscreenCanvas(W, H);
    const ctx = canvas.getContext("2d", { alpha: false });
    const { target, fastStart, toDisk } = await makeTarget(MB, handle);
    output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart }), target });
    const src = new MB.CanvasSource(canvas, { codec, bitrate: MB.QUALITY_HIGH, keyFrameInterval: 2 });
    output.addVideoTrack(src, { frameRate: fps });
    await output.start();
    const start = range.start, n = Math.max(1, Math.round((range.end - range.start) * fps));
    for (let i = 0; i < n; i++) {
      if (cancelled) { await output.cancel(); throw new DOMException("Cancelled", "AbortError"); }
      ctx.fillStyle = GREEN; ctx.fillRect(0, 0, W, H);
      ov.draw(ctx, start + i / fps);
      paintExtra?.(ctx, W, H);
      await src.add(i / fps, 1 / fps);
      if (i % 15 === 0) onProgress?.(i / n);
    }
    src.close();
    await output.finalize();
    onProgress?.(1);
    return { blob: toDisk ? null : new Blob([target.buffer], { type: "video/mp4" }), savedToDisk: toDisk, warnings: [], width: W, height: H, codec };
  })();
  return { promise, cancel: async () => { cancelled = true; } };
}

export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// Ask where to save (Chrome/Edge). Must be called directly from the click handler (user activation).
export async function pickSaveFile(suggestedName) {
  if (typeof window.showSaveFilePicker !== "function") return null;
  return window.showSaveFilePicker({ suggestedName, types: [{ description: "MP4 video", accept: { "video/mp4": [".mp4"] } }] });
}
