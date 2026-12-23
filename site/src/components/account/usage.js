// @ts-check
// Account's usage as a wall: one column of bricks for each thing that moved your minutes, oldest on the left. A video
// is a grey column as tall as the minutes it used; minutes that came in (free, a pack, a bonus) stand with a yellow
// top; a video that was refunded in full is one hollow brick. Drag along the wall (or use the slider under it, or
// the arrow keys) and the line under it says that one in words, with a link to the video in Community. The rows of
// one video (reserved, then adjusted, then refunded) are one column; the list keeps every row, and it's what a
// screen reader reads: a table, always there, shown when "Show as a list" is on.

import { h, fill, when, mins } from './ui.js';
import { pile } from '../faces/room.js';
import { scrub } from './phys.js';
import { brickSays, columnsOf, wallOf } from './amounts.js';

/** @typedef {import('./amounts.js').Row} Row */

const MAX_COLUMNS = 60;

/**
 * @param {{ ledger: Row[], reason: (r: string) => string, names: Map<string, string>, link: (job: string) => string }} o
 *   the server's ledger, the words for each reason, video names by id (when Community's list could be had)
 * @returns {{ el: HTMLElement, table: HTMLElement, stop: () => void }}
 */
export function usageWall({ ledger, reason, names, link }) {
  const all = columnsOf(ledger), cs = all.slice(-MAX_COLUMNS);
  const canvas = /** @type {HTMLCanvasElement} */ (h('canvas', { class: 'wall', 'aria-hidden': 'true' }));
  const range = /** @type {HTMLInputElement} */ (h('input', { type: 'range', id: 'usage-pick', min: '0', max: String(Math.max(0, cs.length - 1)), step: '1', value: String(Math.max(0, cs.length - 1)) }));
  const say = h('p', { class: 'say' }); // not a live region: the slider's own value text says it as it moves
  const note = h('p', { class: 'small' });
  const vname = (/** @type {string} */ id) => names.get(id) || `Video ${id.slice(0, 8)}`;
  const signed = (/** @type {number} */ m) => `${m > 0 ? '+' : m < 0 ? '−' : ''}${mins(Math.abs(m))}`;

  /** @param {number} i */
  const words = (i) => {
    const c = cs[i];
    if (!c) return '';
    const what = c.rows.length === 1 ? reason(c.rows[0].reason) : c.rows.map((r) => `${reason(r.reason).toLowerCase()} ${signed(r.minutes)}`).join(', then ');
    const total = Math.abs(c.minutes) < 0.005 ? 'nothing in the end' : `${signed(c.minutes)} minute${Math.abs(c.minutes) === 1 ? '' : 's'}${c.rows.length > 1 ? ' in all' : ''}`;
    return `${when(c.at)}: ${c.job ? `${vname(c.job)}, ` : ''}${c.rows.length === 1 ? what.toLowerCase() : what}, ${total}.`;
  };
  const pick = (/** @type {number} */ i) => {
    const c = cs[i], text = words(i);
    range.setAttribute('aria-valuetext', text);
    fill(say, text, c?.job ? [' ', h('a', { href: link(c.job) }, 'See it in Community')] : null);
  };

  const draw = () => {
    const { per, hs, cut } = wallOf(cs, p.fits());
    p.columns(hs, (i) => (Math.abs(cs[i].minutes) < 0.005 ? 'spent' : cs[i].minutes > 0 ? 'lit' : 'stone'));
    p.mark(+range.value);
    note.textContent = `${brickSays(per, 'minute')} Grey: minutes a video used. Yellow on top: minutes that came in${cut ? ', cut off at the top when they are taller than the wall' : ''}. Hollow: given back in full.${all.length > cs.length ? ` The wall shows the last ${cs.length}; the list has them all.` : ''}${cs.some((c) => c.job) ? '' : ' Your first video goes up next to it.'}`;
  };
  const p = pile(canvas, { bw: 30, bh: 9, gap: 1, pitch: 40, resized: draw });
  const s = scrub(canvas, p, range, pick);
  if (cs.length) pick(+range.value);

  const table = h('table', { class: 't' }, h('caption', { class: 'vh' }, 'Usage history'),
    h('thead', {}, h('tr', {}, ['When', 'What', 'Minutes', 'Video'].map((x, i) => h('th', { scope: 'col', class: i === 2 ? 'n' : null }, x)))),
    h('tbody', {}, ledger.length ? ledger.map((l) => h('tr', {},
      h('td', {}, when(l.at)), h('td', {}, reason(l.reason)), h('td', { class: 'n' }, `${l.minutes > 0 ? '+' : ''}${l.minutes}`),
      h('td', {}, l.job_id ? h('a', { href: link(l.job_id) }, h('span', { class: 'vh' }, 'This video in Community: '), names.get(l.job_id) || String(l.job_id).slice(0, 8)) : '')))
      : h('tr', {}, h('td', { colspan: 4 }, 'Nothing yet. Your first video shows up here.'))));

  const el = h('div', { class: 'things wallbox' }, cs.length
    ? [h('div', { class: 'wallrow', style: { maxWidth: `${Math.max(240, cs.length * 40)}px` } }, canvas, h('label', { for: 'usage-pick' }, 'Pick one ', h('span', { class: 'hint' }, 'or drag along the wall')), range), say, note]
    : [h('div', { class: 'floor' }), h('p', {}, 'Nothing yet. Your first video shows up here, as a column of bricks.')]);
  return { el, table, stop() { s.stop(); p.stop(); } };
}
