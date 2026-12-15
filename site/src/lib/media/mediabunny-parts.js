// @ts-check
// The reading half of mediabunny: open a video, find its tracks and length, read its sound's samples. Its own lazy
// chunk; the writing half (mediabunny-write.js) loads on top of it only when something is converted or saved.
// Importing by name lets the bundler drop the rest.
import { MP4, QTFF, MATROSKA, WEBM } from 'mediabunny';

export { Input, BlobSource, AudioSampleSink, canEncodeAudio } from 'mediabunny';

/** The containers a video comes in (MP4 and M4V, MOV, MKV, WebM: what Make and Pricing take). Leaving out the
 *  audio-only and streaming ones (MP3, WAV, Ogg, FLAC, ADTS, MPEG-TS, HLS) keeps a third of the package unloaded. */
export const FORMATS = [MP4, QTFF, MATROSKA, WEBM];
