// @ts-check
// Step 2's More options: helpfulness, language, safety, who chat can name, running jokes, storylines, the 13 chat
// moments, the pace (spam waves, chat speed, filler, reaction delay, typing speed, stream delay) and about you.
// One "Go back to the crowd's own settings" puts the room and the pace back, with Undo.

import { S, emit, on, persist, crowdPreset } from './store.js';
import { EFFECT, EVENT_IDS, SAFETY, NAMES, pct } from './words.js';
import { roomNow, setRoom, resetRoom, parseEvents, eventsValue, CHAT_DEFAULTS } from './room.js';
import { $, $$, choice, note, slider } from './ui.js';

/** The pace dials (v1 app.js defs). [key, label, min, max, step, fmt, ends, what it does] */
const PACE = /** @type {const} */ ([
  ['density', 'Chat speed', 0.2, 3, 0.1, (/** @type {number} */ v) => `${v.toFixed(1)}x`, ['slow', 'fast'], 'How many lines the crowd writes, against its usual.'],
  ['filler', 'Filler (lol, W, emotes)', 0, 3, 0.1, (/** @type {number} */ v) => `${v.toFixed(1)}x`, ['none', 'lots'], 'The lol, W and emote lines between the real ones.'],
  ['reaction_delay', 'Reaction delay', 0, 10, 0.1, (/** @type {number} */ v) => `${v.toFixed(1)} s`, ['instant', 'slow to type'], 'How long chatters wait after a moment before they type. A real chat is about 1.4 s.'],
  ['typing_cps', 'Typing speed', 2, 20, 1, (/** @type {number} */ v) => `${v} characters a second`, ['slow', 'fast'], 'How fast they type: long lines land a little later.'],
  ['stream_delay', 'Stream delay', 0, 10, 0.5, (/** @type {number} */ v) => `${v.toFixed(1)} s`, ['none', 'like a laggy stream'], 'Everything in chat arrives this much later, like a stream with lag.'],
]);

/** @param {HTMLElement} root */
export function crowdMore(root) {
  const box = $('[data-more="2"]', root);
  const room = () => roomNow(S.cs, crowdPreset());
  /** @param {string} k @param {any} v */
  const roomSet = (k, v) => { S.cs = setRoom(S.cs, crowdPreset(), k, v); persist(); emit('room'); };
  /** @param {string} k @param {any} v */
  const paceSet = (k, v) => { S.cs = { ...S.cs, [k]: v }; persist(); emit('room'); };

  const help = slider({ label: 'Helpfulness', min: 0, max: 1, step: 0.05, value: 0.3, fmt: pct, ends: ['just vibes', 'real tips'], effect: EFFECT.helpfulness, onInput: (v) => roomSet('helpfulness', v) });
  $('[data-dials-more]', box).replaceChildren(help.wrap);

  const lang = /** @type {HTMLSelectElement} */ ($('[data-lang]', box));
  lang.addEventListener('change', () => roomSet('language', lang.value));

  const safety = choice({ legend: 'Safety', name: 'mk-safety', options: [['standard', 'Standard'], ['strict', 'Strict']], value: 'standard', hint: SAFETY.standard,
    onPick: (v) => { roomSet('safety', v); safety.set(v, SAFETY[/** @type {'standard' | 'strict'} */ (v)]); } });
  $('[data-safety]', box).replaceChildren(safety.wrap);
  const names = choice({ legend: 'Who chat can name', name: 'mk-names', options: [['anyone', 'Anyone'], ['creator_only', 'Only you']], value: 'anyone', hint: NAMES.anyone,
    onPick: (v) => { roomSet('names', v); names.set(v, NAMES[/** @type {'anyone' | 'creator_only'} */ (v)]); } });
  $('[data-names]', box).replaceChildren(names.wrap);

  for (const t of $$('[data-toggle]', box)) t.addEventListener('change', () => roomSet(t.dataset.toggle, t.checked));

  // chat moments
  const evs = /** @type {HTMLInputElement[]} */ ($$('[data-ev]', box));
  const evSet = (/** @type {Set<string>} */ on) => roomSet('events', eventsValue(on));
  evs.forEach((c) => c.addEventListener('change', () => evSet(new Set(evs.filter((x) => x.checked).map((x) => x.dataset.ev)))));
  $$('[data-ev-all]', box).forEach((b) => b.addEventListener('click', () => evSet(new Set(b.dataset.evAll === 'all' ? EVENT_IDS : []))));

  // pace and about you
  const spam = /** @type {HTMLInputElement} */ ($('[data-spam]', box));
  spam.addEventListener('change', () => paceSet('spam_waves', spam.checked));
  const pace = Object.fromEntries(PACE.map(([k, label, min, max, step, fmt, ends, does]) => [k,
    slider({ label, min, max, step, value: S.cs[k] ?? CHAT_DEFAULTS[k], fmt, ends: [...ends], effect: () => does, onInput: (v) => paceSet(k, v) })]));
  $('[data-pace]', box).replaceChildren(...Object.values(pace).map((s) => s.wrap));
  const texts = /** @type {(HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement)[]} */ ($$('[data-text]', box));
  texts.forEach((el) => el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
    paceSet(/** @type {string} */ (el.dataset.text), el.value);
    if (el.dataset.text === 'extra') $('[data-extra-n]', box).textContent = `${el.value.length}/300`;
  }));

  $('[data-room-reset]', box).addEventListener('click', () => {
    const { settings, before } = resetRoom(S.cs);
    S.cs = settings; persist(); emit('room');
    note("Back to the crowd's own room and the usual pace.", { undo: () => { S.cs = before; persist(); emit('room'); } });
  });

  function paint() {
    const r = room();
    help.set(r.helpfulness);
    lang.value = r.language; $('[data-lang-eff]', box).textContent = EFFECT.language(r.language);
    safety.set(r.safety, SAFETY[/** @type {'standard' | 'strict'} */ (r.safety)] || SAFETY.standard);
    names.set(r.names, NAMES[/** @type {'anyone' | 'creator_only'} */ (r.names)] || NAMES.anyone);
    for (const t of $$('[data-toggle]', box)) t.checked = !!r[t.dataset.toggle];
    const on = parseEvents(r.events);
    evs.forEach((c) => { c.checked = on.has(c.dataset.ev); });
    $('[data-ev-eff]', box).textContent = on.size === EVENT_IDS.length ? 'All 13 kinds of moment can happen.' : on.size ? `${on.size} of 13 kinds of moment can happen.` : 'No chat moments: just reactions to the video.';
    spam.checked = S.cs.spam_waves !== false;
    for (const [k, s] of Object.entries(pace)) s.set(S.cs[k] ?? CHAT_DEFAULTS[/** @type {keyof typeof CHAT_DEFAULTS} */ (k)]);
    texts.forEach((el) => { const v = S.cs[/** @type {string} */ (el.dataset.text)] || ''; if (el.value !== v) el.value = v; });
    $('[data-extra-n]', box).textContent = `${(S.cs.extra || '').length}/300`;
  }
  on('room', paint); on('style', paint); on('styles', paint);
  paint();
}
