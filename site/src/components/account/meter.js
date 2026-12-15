// @ts-check
// Your minutes as bricks: one concrete brick per minute you have left (or per few minutes on a big balance), in one
// pile per place they come from (a pack, the free ones, a bonus), and a slider: "a video this long" lifts that many
// bricks off the end so you can see what's left after it. The server sends the piles in the order it spends them,
// so the first one spent sits at the end the slider lifts from, and the words say which minutes a video would use.
// Only the server's own numbers are drawn: whole bricks only, so no brick ever stands for a minute you don't have.
// The numbers are always written out beside it, and the slider is a real range input.

import { h, mins, day } from './ui.js';
import { spendFrom, pilesOf } from './amounts.js';

/** @typedef {import('./amounts.js').Bucket} Bucket */

const MAX_BRICKS = 40;
const KIND = /** @type {Record<string, string>} */ ({ free: 'Free', plan: 'Old plan', topup: 'Old top-up', admin: 'Bonus', bonus: 'Referral bonus', pack: 'Pack' });

/** @param {string} kind */
const kindName = (kind) => KIND[kind] || kind[0].toUpperCase() + kind.slice(1);

/**
 * @param {{ left: number, longest: number, buckets?: Bucket[] }} o  minutes left (the server's number), the longest
 *   video the plan takes, and where they come from (in the order they're spent)
 * @returns {HTMLElement}
 */
export function brickMeter({ left, longest, buckets = [] }) {
  const per = Math.max(1, Math.ceil(left / MAX_BRICKS));
  const piles = pilesOf(buckets);
  if (!piles.length && left > 0) piles.push({ kind: '', remaining_minutes: left });
  const top = Math.max(1, Math.min(Math.floor(longest) || 1, 180));
  // last spent on the left, first spent on the right: the slider lifts from the right
  const groups = [...piles].reverse().map((b) => ({ b, bricks: Array.from({ length: Math.floor(b.remaining_minutes / per) }, () => h('i', { class: 'brick' })) }));
  const bricks = groups.flatMap((g) => g.bricks), full = bricks.length;
  const range = /** @type {HTMLInputElement} */ (h('input', { type: 'range', id: 'meter-video', min: '1', max: String(top), step: '1', value: String(Math.min(top, Math.max(1, Math.round(Math.min(left, 4))))) }));
  const say = h('output', { for: 'meter-video', class: 'say' });
  const named = piles.length > 1 || !!piles[0]?.kind;
  const draw = () => {
    const v = +range.value, take = Math.min(full, Math.ceil(v / per));
    bricks.forEach((b, i) => b.classList.toggle('taken', i >= full - take));
    if (v > left) { say.textContent = `A ${v}-minute video needs more than the ${mins(left)} minutes you have left.`; return; }
    const from = spendFrom(piles, v);
    const which = piles.length > 1 && from.length ? ` It uses ${from.map((f, i) => `${i ? 'then ' : ''}${mins(f.take)} ${kindName(f.kind).toLowerCase()} minute${f.take === 1 ? '' : 's'}`).join(', ')}.` : '';
    say.textContent = `A ${v}-minute video leaves ${mins(left - v)} of your ${mins(left)} minutes.${which}`;
  };
  range.addEventListener('input', draw);
  draw();
  return h('div', { class: 'meter' },
    h('ul', { class: 'piles', 'aria-label': 'Where your minutes come from' }, groups.map(({ b, bricks: bs }) => h('li', {},
      h('span', { class: 'bricks things', 'aria-hidden': 'true' }, bs),
      named ? h('span', { class: 'pl' }, h('b', {}, mins(b.remaining_minutes)), ` ${kindName(b.kind).toLowerCase()} minutes, ${b.expires_at ? `until ${day(b.expires_at)}` : 'no expiry'}`) : null))),
    h('div', { class: 'field' }, h('label', { for: 'meter-video' }, 'A video this long ', h('span', { class: 'hint' }, `1 to ${top} minutes, the longest you can make`)), range, say),
    h('p', { class: 'small things' }, per > 1 ? `One brick is ${per} minutes.` : 'One brick is one minute.', named && piles.length > 1 ? ' The ones on the right go first.' : ''));
}
