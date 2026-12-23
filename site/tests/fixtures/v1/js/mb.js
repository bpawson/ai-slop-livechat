// Mediabunny (WebCodecs demux/mux/convert), loaded lazily from jsdelivr so pages that don't need it stay light.
export const MEDIABUNNY_URL = "https://cdn.jsdelivr.net/npm/mediabunny@1.61.3/dist/bundles/mediabunny.min.mjs";
let p = null;
export function loadMediabunny() {
  if (!p) p = import(MEDIABUNNY_URL).catch((e) => { p = null; throw new Error(`Couldn't load the video toolkit (${e.message}). Check your connection.`); });
  return p;
}
export const hasWebCodecs = () => typeof window.VideoEncoder === "function" && typeof window.VideoFrame === "function";
export const hasAudioCodecs = () => typeof window.AudioDecoder === "function" && typeof window.AudioEncoder === "function";
