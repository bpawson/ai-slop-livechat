// @ts-check
// How many are watching: one slider from a handful to twenty thousand (the engine takes any count, slopchat
// settings "audience"), the room filling with bricks as it goes up, and the chat on the clip switching to the
// engine's real chat for the nearest room it has written for this clip: tiny (~8), the usual (~200), huge (~20k).

import { room } from './room.js';

const MIN = 8, MAX = 20000, STEPS = 1000;
/** The engine's rooms that have a real chat for the sample clip (public/demo/chat.<crowd>[.<variant>].json). */
export const BANDS = [
  { variant: 'tiny', viewers: 8, upTo: 40, says: 'calm, chat talks to you by name and notices everyone' },
  { variant: '', viewers: 200, upTo: 2000, says: 'the usual room, a mix of regulars and drive-bys' },
  { variant: 'huge', viewers: 20000, upTo: Infinity, says: 'fast, short and loud, spam walls at the big moments' },
];

/** slider position (0..STEPS) <-> viewers, on a log scale so a handful and twenty thousand both get room */
export const toViewers = (/** @type {number} */ x) => Math.round(MIN * (MAX / MIN) ** (x / STEPS));
const toSlider = (/** @type {number} */ v) => Math.round(STEPS * Math.log(Math.max(MIN, Math.min(MAX, v)) / MIN) / Math.log(MAX / MIN));
/** a count as people say it: 8, 40, 230, 1,200, 20,000 */
export const nice = (/** @type {number} */ v) => { const p = 10 ** Math.max(0, Math.floor(Math.log10(v)) - 1); return Math.round(v / p) * p; };
export const say = (/** @type {number} */ v) => nice(v).toLocaleString('en');
const bandOf = (/** @type {number} */ v) => /** @type {typeof BANDS[number]} */ (BANDS.find((b) => v < b.upTo));
/** bricks in the room: a few for a handful, a full pile for twenty thousand */
const bricksFor = (/** @type {number} */ v) => Math.round(3 + 157 * toSlider(v) / STEPS);

/**
 * @param {HTMLElement} root  holds input[type=range][data-viewers], [data-viewers-out] and canvas[data-room]
 * @param {number} start  viewers to start at
 * @param {(viewers: number, band: typeof BANDS[number], moved: boolean) => void} changed  at the start (moved false) and on
 *   every move (the band may be the same)
 */
export function audience(root, start, changed) {
  const input = /** @type {HTMLInputElement} */ (root.querySelector('[data-viewers]'));
  const out = /** @type {HTMLElement} */ (root.querySelector('[data-viewers-out]'));
  const r = room(/** @type {HTMLCanvasElement} */ (root.querySelector('[data-room]')));
  input.max = String(STEPS);
  input.value = String(toSlider(start));
  const update = (moved = true) => {
    const v = toViewers(+input.value);
    out.textContent = `~${say(v)}`;
    input.setAttribute('aria-valuetext', `about ${say(v)} watching`);
    r.set(bricksFor(v));
    changed(nice(v), bandOf(v), moved);
  };
  const onInput = () => update();
  input.addEventListener('input', onInput);
  update(false);
  return { stop() { input.removeEventListener('input', onInput); r.stop(); } };
}
