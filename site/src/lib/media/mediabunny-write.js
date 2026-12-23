// @ts-check
// The writing half of mediabunny, on top of the reading half: convert (the sound for the upload plan) and make files
// (the MP4s step 5 saves). Its own lazy chunk; nothing loads it until a run sends sound or a save starts.
export * from './mediabunny-parts.js';
export {
  Output, BufferTarget, StreamTarget, WavOutputFormat, WebMOutputFormat, Mp4OutputFormat, Conversion, CanvasSource,
  QUALITY_HIGH, getFirstEncodableVideoCodec,
} from 'mediabunny';
