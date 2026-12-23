// @ts-check
// Step 3's More options: exact size and spot (width, top and bottom edges, edge margin, text size, panel
// see-through, how fast new lines come in, upright videos, avatars), fonts and colours (font, name colours, the
// text, panel, bubble and outline colours, how new lines come in, bubbles, name: message, timestamps, badges, fade,
// the header strip, bold names, and the sizes), and the label: AI SLOP LIVECHAT is always on; the small text
// under it is yours, and with bought minutes so are its colours (labelColors keeps its letters readable whatever is
// picked, and says so). "Go back to the default look" has Undo. The size and spot ranges are the ones the chat can
// be dragged across on the preview (place.js LIMITS).

import { S, emit, on, persist, limits } from './store.js';
import { DEFAULT_OVERLAY } from '../components/chat/skins.js';
import { LIMITS } from '../components/chat/place.js';
import { labelColors, contrast, rgb, LABEL_CONTRAST } from '../components/chat/colors.js';
import { FONTS, pct } from './words.js';
import { $, $$, h, uid, note, slider } from './ui.js';

const num = (/** @type {number} */ d) => (/** @type {number} */ v) => v.toFixed(d);
/** What each one does, in a line, shown under it. */
const DOES = /** @type {Record<string, (v: number) => string>} */ ({
  width: (v) => `The chat is ${Math.round(v * 100)}% as wide as the video.`,
  top: () => 'Where the top of the chat sits, from the top of the video.',
  bottom: () => 'Where the bottom of the chat sits: keep it above the game\'s HUD.',
  margin: () => 'The gap between the chat and the edge of the video.',
  font_scale: () => 'Everything in the chat, bigger or smaller together.',
  opacity: (v) => (v < 0.15 ? 'No panel: lines float on the video (add an outline so they read).' : 'How much of the video shows through the panel.'),
  anim_ms: (v) => (v === 0 ? 'New lines just appear.' : 'How long a new line takes to slide or fade in.'),
  text_size: () => 'The letters alone, in pixels on a 1080p video.',
  line_height: () => 'Room between the lines of a long message.',
  radius: () => 'How round the panel and bubble corners are.',
  outline: (v) => (v ? 'A dark edge round every letter, for reading over bright video.' : 'No edge round the letters.'),
  bubble_opacity: () => 'How much shows through each message bubble (with Message bubbles on).',
});
/** [key, label, min, max, step, fmt] */
const PLACE = /** @type {const} */ ([
  ['width', 'Width', ...LIMITS.width, 0.01, pct], ['top', 'Top edge', 0, LIMITS.top, 0.01, pct], ['bottom', 'Bottom edge', LIMITS.bottom, 1, 0.01, pct],
  ['margin', 'Edge margin', 0, LIMITS.margin, 0.002, pct], ['font_scale', 'Text size', 0.5, 2, 0.05, (/** @type {number} */ v) => `${v.toFixed(2)}x`],
  ['opacity', 'Panel see-through', 0, 1, 0.01, (/** @type {number} */ v) => `${Math.round((1 - v) * 100)}% see-through`],
  ['anim_ms', 'How fast new lines come in', 0, 600, 10, (/** @type {number} */ v) => `${v} ms`],
]);
const STYLE = /** @type {const} */ ([
  ['text_size', 'Letter size', 10, 40, 1, (/** @type {number} */ v) => `${v} px at 1080p`], ['line_height', 'Line spacing', 1, 2, 0.02, num(2)],
  ['radius', 'Corner radius', 0, 30, 1, (/** @type {number} */ v) => `${v} px`], ['outline', 'Text outline', 0, 6, 0.5, (/** @type {number} */ v) => `${v} px`],
  ['bubble_opacity', 'Bubble see-through', 0, 1, 0.01, (/** @type {number} */ v) => `${Math.round((1 - v) * 100)}% see-through`],
]);
const COLOURS = /** @type {const} */ ([['text_color', 'Text colour'], ['panel_color', 'Panel colour'], ['bubble_color', 'Bubble colour'], ['outline_color', 'Outline colour']]);

/** @param {HTMLElement} root */
export function lookMore(root) {
  const box = $('[data-more="3"]', root);
  /** @param {Record<string, any>} patch */
  const set = (patch) => { S.overlay = { ...S.overlay, ...patch }; persist(); emit('overlay'); };
  const mk = (/** @type {readonly any[]} */ rows) => Object.fromEntries(rows.map(([k, label, min, max, step, fmt]) =>
    [k, slider({ label, min, max, step, value: S.overlay[k], fmt, effect: DOES[k], onInput: (v) => set({ [k]: v }) })]));
  const place = mk(PLACE), style = mk(STYLE);
  $('[data-ov-place]', box).replaceChildren(...Object.values(place).map((s) => s.wrap));
  $('[data-ov-sliders]', box).replaceChildren(...Object.values(style).map((s) => s.wrap));

  // fonts and colours
  /** @param {string} label @param {HTMLElement} control */
  const field = (label, control) => { const id = uid('ov'); control.id = id; return h('p.mk-field', null, h('label', { for: id }, label), control); };
  const font = h('select', { onchange: () => set({ font: font.value }) }, FONTS.map(([v, n]) => h('option', { value: v }, n)));
  const names = h('select', { onchange: () => set({ name_colors: names.value === 'one' ? nameCol.value : names.value }) },
    h('option', { value: 'role' }, 'By role (mods, members, you)'), h('option', { value: 'vivid' }, 'A colour per chatter'), h('option', { value: 'one' }, 'One colour'));
  const nameCol = h('input', { type: 'color', onchange: () => set({ name_colors: nameCol.value }) });
  const nameColWrap = field('Name colour', nameCol);
  const anim = h('select', { onchange: () => set(anim.value === 'none' ? { animate: false } : { animate: true, anim: anim.value }) },
    h('option', { value: 'scroll' }, 'Slide up'), h('option', { value: 'fade' }, 'Fade in'), h('option', { value: 'none' }, 'Just appear'));
  const colours = COLOURS.map(([k, label]) => { const c = h('input', { type: 'color', dataset: { col: k }, onchange: () => set({ [k]: c.value }) }); return field(label, c); });
  $('[data-ov-style]', box).replaceChildren(field('Font', font), field('Name colours', names), nameColWrap, ...colours, field('New lines', anim));

  const layout = /** @type {HTMLSelectElement} */ ($('[data-ov="layout"]', box));
  layout.addEventListener('change', () => set({ layout: layout.value }));
  const sub = /** @type {HTMLInputElement} */ ($('[data-ov="sublabel"]', box));
  sub.addEventListener('input', () => set({ sublabel: sub.value.slice(0, 40) }));
  for (const c of /** @type {HTMLInputElement[]} */ ($$('[data-ovc]', box))) {
    c.addEventListener('change', () => set(c.dataset.ovc === 'bold' ? { name_weight: c.checked ? 700 : 500 } : { [c.dataset.ovc]: c.checked }));
  }
  // the label's colours: with bought minutes; the letters always read
  const lcBox = $('[data-spot="label-colours"]', box), lcSay = $('[data-lc-say]', box);
  const lcs = /** @type {HTMLInputElement[]} */ ($$('[data-lc]', lcBox));
  for (const c of lcs) c.addEventListener('input', () => set({ [/** @type {string} */ (c.dataset.lc)]: c.value }));
  $('[data-lc-reset]', lcBox).addEventListener('click', () => {
    const before = { ...S.overlay };
    set({ label_color: DEFAULT_OVERLAY.label_color, label_ink: DEFAULT_OVERLAY.label_ink });
    note('The label is yellow again.', { undo: () => { S.overlay = before; persist(); emit('overlay'); } });
  });
  function paintLabel() {
    const mine = !!limits().label_restyle, o = S.overlay;
    lcBox.toggleAttribute('data-locked', !mine);
    for (const c of lcs) { const k = /** @type {string} */ (c.dataset.lc); c.disabled = !mine; c.value = mine ? o[k] : DEFAULT_OVERLAY[/** @type {keyof typeof DEFAULT_OVERLAY} */ (k)]; }
    $('[data-lc-reset]', lcBox).hidden = !mine || (o.label_color === DEFAULT_OVERLAY.label_color && o.label_ink === DEFAULT_OVERLAY.label_ink);
    if (!mine) { lcSay.textContent = 'Its colours are yours to pick once you have bought minutes. It stays on either way.'; return; }
    const lc = labelColors(o.label_color, o.label_ink), ratio = contrast(rgb(lc.plate), rgb(lc.ink)).toFixed(1);
    const ink = lc.ink === '#000000' ? 'black' : 'white', shade = lc.ink === '#000000' ? 'lighter' : 'darker';
    lcSay.textContent = !lc.fixed ? 'The letters stay easy to read on it.'
      : `Those letters wouldn't read on that colour, so they're drawn ${ink}${lc.plate !== o.label_color ? ` and the label goes a shade ${shade}` : ''}, so they stay easy to read.`;
    lcSay.title = `Contrast ${ratio} to 1 (never under ${LABEL_CONTRAST})`;
  }

  $('[data-ov-reset]', box).addEventListener('click', () => {
    const before = { ...S.overlay };
    S.overlay = { ...DEFAULT_OVERLAY }; persist(); emit('overlay');
    note('Back to the default look and spot.', { undo: () => { S.overlay = before; persist(); emit('overlay'); } });
  });

  function paint() {
    const o = S.overlay;
    for (const [k, s] of Object.entries({ ...place, ...style })) s.set(o[k]);
    font.value = o.font;
    const one = typeof o.name_colors === 'string' && o.name_colors.startsWith('#');
    names.value = one ? 'one' : o.name_colors; nameColWrap.hidden = !one; if (one) nameCol.value = o.name_colors;
    anim.value = o.animate === false ? 'none' : o.anim;
    $$('[data-col]', box).forEach((c) => { c.value = o[c.dataset.col]; });
    layout.value = o.layout || 'auto';
    if (sub.value !== (o.sublabel || '')) sub.value = o.sublabel || '';
    for (const c of /** @type {HTMLInputElement[]} */ ($$('[data-ovc]', box))) c.checked = c.dataset.ovc === 'bold' ? o.name_weight >= 700 : !!o[c.dataset.ovc];
    $('[data-label-free]', box).textContent = limits().label_large ? 'On Free it shows bigger.' : '';
    paintLabel();
  }
  // a drag on the preview moves only the size and spot sliders
  on('overlay', (why) => { if (why === 'place') for (const [k, s] of Object.entries(place)) s.set(S.overlay[k]); else paint(); });
  on('me', paint);
  paint();
}
