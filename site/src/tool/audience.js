// @ts-check
// How many are watching, as one number the visitor slides: viewers, from a handful to a hundred thousand. The
// engine takes chat.audience as a preset name or a viewer count and log-interpolates between its presets
// (slopchat/generate.py AUDIENCE and audience()); this is the same table and the same maths, so what the slider
// says (chatters, the nearest kind of room) is what the engine does. A count on a preset's own number is sent as
// that preset's name, so the crowds' own rooms and the demo's fixtures still match. No DOM: unit-tested.

import { AUDIENCES } from './words.js';

/** slopchat/generate.py AUDIENCE: viewers and chatters per preset (the other knobs follow the same curve). */
const PTS = Object.freeze(AUDIENCES.map((a) => ({ id: a.id, viewers: +a.viewers.replace(/[~k]/g, '') * (a.viewers.endsWith('k') ? 1000 : 1), crowd: a.chatters })));
const MIN_VIEWERS = 1, MAX_VIEWERS = 100000;

/** A preset name or a count -> viewers. @param {string | number | undefined} a */
export function viewersOf(a) {
  const p = PTS.find((x) => x.id === a);
  if (p) return p.viewers;
  const v = +(a ?? NaN);
  return Number.isFinite(v) && v >= 1 ? v : 200;
}

/**
 * What a viewer count means to the engine: chatters (crowd_size scales them, 30 = as is) and the nearest preset.
 * @param {number} viewers @param {number} [crowdSize]
 * @returns {{ viewers: number, chatters: number, id: string }}
 */
export function audienceAt(viewers, crowdSize = 30) {
  const v = Math.max(1, viewers);
  const lo = PTS.filter((p) => p.viewers <= v).at(-1) || PTS[0], hi = PTS.find((p) => p.viewers >= v) || PTS.at(-1);
  let crowd = lo.crowd, id = lo.id;
  if (lo !== hi) {
    const f = (Math.log(v) - Math.log(lo.viewers)) / (Math.log(hi.viewers) - Math.log(lo.viewers));
    crowd = lo.crowd + (hi.crowd - lo.crowd) * f;
    id = v < Math.sqrt(lo.viewers * hi.viewers) ? lo.id : hi.id;
  } else if (v > hi.viewers) id = hi.id;
  return { viewers: v, chatters: Math.max(5, Math.round((crowd * crowdSize) / 30)), id };
}

/** What Make sends for a viewer count: a preset's name on its own number (within 3%), else the count. @param {number} viewers */
export function audienceValue(viewers) {
  const p = PTS.find((x) => Math.abs(x.viewers - viewers) / x.viewers < 0.03);
  return p ? p.id : String(Math.round(viewers));
}

/** The slider: 0..1000 on a log scale <-> viewers, rounded to two figures. */
export const toViewers = (/** @type {number} */ pos) => round2(MIN_VIEWERS * (MAX_VIEWERS / MIN_VIEWERS) ** (pos / 1000));
export const toPos = (/** @type {number} */ v) => Math.round((Math.log(Math.max(MIN_VIEWERS, v) / MIN_VIEWERS) / Math.log(MAX_VIEWERS / MIN_VIEWERS)) * 1000);
/** 1234 -> 1200, 8 -> 8. @param {number} v */
export function round2(v) {
  if (v < 10) return Math.max(1, Math.round(v));
  const k = 10 ** (Math.floor(Math.log10(v)) - 1);
  return Math.round(v / k) * k;
}
/** The nearest preset's name, for the sample chats and the demo's fixtures. @param {string | number | undefined} a */
export const audienceName = (a) => audienceAt(viewersOf(a)).id;

/** 20000 -> "20,000". @param {number} v */
export const fmtViewers = (v) => Math.round(v).toLocaleString('en');
