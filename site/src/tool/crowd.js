// @ts-check
// Step 2, who's watching: the crowd (eight, three on Free, plus your own), how many are watching, the three dials
// that matter most, one line saying whose room this is, and "the room, right now": a few of the crowd's real lines
// for our clip with these settings. More options, real people and your own crowds live next door.

import { S, emit, on, persist, crowdPreset, crowdMeta } from './store.js';
import { AUDIENCES, EFFECT, pct, lineChars, LOCKED } from './words.js';
import { audienceAt, audienceValue, audienceName, viewersOf, toViewers, toPos, fmtViewers } from './audience.js';
import { roomPile } from './roompile.js';
import { carry } from '../lib/carry.js';
import { roomNow, setRoom, roomChanged, resetRoom } from './room.js';
import { sampleChat } from './sample.js';
import { $, $$, h, note, slider, group } from './ui.js';

/** @param {HTMLElement} root */
export function stepCrowd(root) {
  const box = $('#step-2', root);
  const room = () => roomNow(S.cs, crowdPreset());

  // ---- the crowd
  function paintCrowds() {
    for (const lab of $$('[data-crowd]', box)) {
      const name = lab.dataset.crowd, p = S.styles.presets.find((x) => x.name === name);
      const input = $('input', lab), lockedOut = p?.allowed === false;
      input.checked = !S.style.custom_id && S.style.name === name;
      input.disabled = lockedOut;
      $('.mk-lockt', lab).hidden = !lockedOut;
    }
    const meta = crowdMeta(), p = crowdPreset();
    $('[data-crowd-tag]', box).textContent = S.style.custom_id ? `${meta.label}: your own crowd, based on ${p?.label || meta.base}.`
      : `${p?.label || S.style.name}: ${p?.tagline || ''}. You can write it again as another crowd later without paying for the video twice.`
        + (S.styles.presets.some((x) => x.allowed === false) ? ` The crowds marked "${LOCKED}" come with a minute pack (see Pricing).` : '');
  }
  $$(`input[name="${group('mk-crowd')}"]`, box).forEach((r) => r.addEventListener('change', () => pick(r.value, null)));
  /** @param {string} name @param {number | null} custom */
  function pick(name, custom) {
    S.style = { name, custom_id: custom };
    if (!custom) carry.put({ crowd: name }); // Home and Crowds show the same pick
    persist(); emit('style');
  }

  // ---- how many are watching: one slider, viewers on a log scale, mapped onto the engine as it maps them
  const say = (/** @type {number} */ pos) => { const a = audienceAt(toViewers(pos), S.cs.crowd_size ?? 30); return `${a.chatters} of them chatting. ${AUDIENCES.find((x) => x.id === a.id)?.eff || ''}`; };
  const aud = slider({ label: 'How many are watching', min: 0, max: 1000, step: 1, value: toPos(200), fmt: (pos) => `${fmtViewers(toViewers(pos))} viewers`,
    ends: ['a handful', '100,000'], effect: say, onInput: (pos) => change('audience', audienceValue(toViewers(pos))) });
  $('[data-aud-slider]', box).replaceWith(aud.wrap);
  $$('[data-aud-preset]', box).forEach((b) => b.addEventListener('click', () => change('audience', b.dataset.audPreset)));
  const pile = roomPile($('[data-room-pile]', box));
  /** @param {string} k @param {any} v */
  function change(k, v) {
    S.cs = setRoom(S.cs, crowdPreset(), k, v); persist(); emit('room');
    if (k === 'audience') carry.put({ viewers: viewersOf(v) });
  }
  const dials = {
    regulars: slider({ label: 'Regulars', min: 0, max: 1, step: 0.05, value: 0.5, fmt: pct, ends: ['strangers', 'tight community'], effect: EFFECT.regulars, onInput: (v) => change('regulars', v) }),
    humor: slider({ label: 'How funny', min: 0, max: 1, step: 0.05, value: 0.6, fmt: pct, ends: ['straight', 'all jokes'], effect: EFFECT.humor, onInput: (v) => change('humor', v) }),
    wordiness: slider({ label: 'Line length', min: 0, max: 1, step: 0.05, value: 0.25, fmt: (v) => `~${lineChars(v)} characters`, ends: ['short', 'long'], effect: EFFECT.wordiness, onInput: (v) => change('wordiness', v) }),
  };
  $('[data-dials]', box).replaceChildren(...Object.values(dials).map((d) => d.wrap));

  function paintRoom() {
    const r = room(), v = viewersOf(r.audience), a = audienceAt(v, S.cs.crowd_size ?? 30);
    aud.set(toPos(v));
    $$('[data-aud-preset]', box).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.audPreset === r.audience)));
    for (const [k, d] of Object.entries(dials)) d.set(r[k]);
    pile.set({ chatters: a.chatters, regulars: r.regulars, humor: r.humor, chars: lineChars(r.wordiness) });
    const p = crowdPreset(), changed = roomChanged(S.cs);
    $('[data-room-from]', box).replaceChildren(changed ? `Changed from ${p?.label || S.style.name}'s own room. ` : `This is ${p?.label || S.style.name}'s own room.`,
      ...(changed ? [h('button.mk-link', { type: 'button', onclick: goBack }, "Go back to the crowd's own settings")] : []));
  }
  function goBack() {
    const { settings, before } = resetRoom(S.cs);
    S.cs = settings; persist(); emit('room');
    note("Back to the crowd's own room and the usual pace.", { undo: () => { S.cs = before; persist(); emit('room'); } });
  }

  // ---- the room, right now: the crowd's own lines for our clip, with these settings
  let shown = '';
  async function roomView() {
    const view = $('[data-roomview]', box), r = { ...room(), audience: audienceName(room().audience) }, key = `${crowdMeta().base}|${r.audience}|${r.language}`;
    if (key === shown) return;
    shown = key;
    try {
      const chat = await sampleChat(crowdMeta().base, r);
      if (shown !== key) return;
      const regs = (chat.plan?.cast || []).slice(0, 3).map((/** @type {any} */ c) => c.user);
      const lines = chat.messages.filter((/** @type {any} */ m) => m.kind === 'ai').filter((/** @type {any} */ _m, /** @type {number} */ i, /** @type {any[]} */ all) => i % Math.max(1, Math.floor(all.length / 5)) === 0).slice(0, 5);
      view.replaceChildren(h('h3', null, 'The room, right now'),
        h('p.small', null, `${chat.crowd?.filter((/** @type {any} */ u) => !u.drive_by && u.role !== 'real').length || 'A few'} chatters in our clip${regs.length ? `; regulars like ${regs.join(', ')}` : ''}.`),
        h('ol.mk-mini', { 'aria-label': `A few lines ${crowdMeta().label} wrote for our clip` }, lines.map((/** @type {any} */ m) => h('li', null, h('b', null, m.user), ' ', m.text))));
    } catch { view.replaceChildren(); }
  }

  on('styles', () => { paintCrowds(); paintRoom(); roomView(); });
  on('style', () => { paintCrowds(); paintRoom(); roomView(); });
  on('room', () => { paintRoom(); roomView(); });
  paintCrowds(); paintRoom();
  return { pick, change, room, stop: () => pile.stop() };
}
