// @ts-check
// In-browser extraction per the server's upload plan. The video file never leaves the device: only
// 512px JPEG frames and 16 kHz mono audio segments are uploaded.
//
//   const info = await probe(file, videoEl);
//   const { times } = await adaptiveTimes(file, info, plan.frames, { duration: info.duration });
//   for await (const f of frames(file, times)) ...
//   for await (const a of audioSegments(file, plan.audio.segments, info.audioFormat, info.audioPath)) ...

export { probe, audioSegments, wav16 } from './audio.js';
export { frames } from './frames.js';
export { adaptiveTimes, audioLevels, findPeaks, extraTimes, maxExtraFrames } from './adaptive.js';
export { loadMediabunny, loadMediabunnyWrite, hasWebCodecs, hasAudioCodecs } from './mediabunny.js';
export { parseLiveChat } from '../replay.js';
