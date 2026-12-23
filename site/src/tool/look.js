// @ts-check
// Step 3's Style the chat, and every way into it: the Style the chat button by the steps, a click on the chat on
// the preview, Help's "Show me" (/make/#spot-style) and a look picked on another face (carry.js, ?skin=). Here: the
// eight looks as small pictures of this chat on this video (zoomed in on the panel, so the letters show), the
// placements, left or right. Every change shows on the preview at once and costs nothing. The chat on the preview
// can be pushed around (look-drag.js); Match my video and your own looks are look-mine.js; exact size and spot,
// fonts and colours and the label are look-more.js.

import { S, emit, on, persist, drawnOverlay } from './store.js';
import { ChatOverlay, SKINS, applySkin } from '../components/chat/overlay.js';
import { boxOf } from '../components/chat/place.js';
import { PLACEMENTS } from './words.js';
import { carry } from '../lib/carry.js';
import { lookDrag } from './look-drag.js';
import { lookMine } from './look-mine.js';
import { $, $$, h, choice, note, group } from './ui.js';

const TW = 288, TH = 162; // a thumbnail's pixels: shown about 150 wide, sharp on a 2x screen
const RW = 1280, RH = 720; // drawn at this size, then the panel is cut out of it
/** The thumbnails' own layout: the whole panel in a 16:9 box, the letters big enough to see the font. */
const THUMB = Object.freeze({ side: 'right', width: 0.3, top: 0.1, bottom: 0.4, margin: 0.03, font_scale: 1.8, animate: false, layout: 'landscape' });

/** @param {string | undefined} id @returns {id is keyof typeof SKINS} */
const isSkin = (id) => !!id && Object.prototype.hasOwnProperty.call(SKINS, id);

/** @param {HTMLElement} root @param {{ p: import('./player.js').Player }} o */
export function look(root, { p }) {
  const box = $('#step-3', root);
  const poster = new Image();
  poster.src = '/media/poster.jpg';

  /** Brings Style the chat into view, on step 3, lit (the same as Help's Show me). */
  function open() {
    history.replaceState(history.state, '', `${location.pathname}${location.search}`);
    location.hash = 'spot-style';
  }
  $('[data-style-open]', root)?.addEventListener('click', open);

  /** @param {keyof typeof SKINS} id @param {string} [from] */
  function setSkin(id, from = '') {
    const before = { ...S.overlay };
    S.overlay = applySkin(S.overlay, id);
    persist(); emit('overlay');
    note(`${SKINS[id].label}${from}. Your spot and size stay.`, { undo: () => { S.overlay = before; persist(); emit('overlay'); } });
  }
  const grid = $('[data-looks]', box);
  grid.replaceChildren(...Object.entries(SKINS).map(([id, s]) => h('label.mk-look', null,
    h('input', { type: 'radio', name: group('mk-skin'), value: id, onchange: () => setSkin(/** @type {keyof typeof SKINS} */ (id)) }),
    h('canvas', { width: TW, height: TH, 'aria-hidden': 'true', dataset: { thumb: id } }),
    h('span', null, h('b', null, s.label), h('small', null, s.blurb)))));

  /** One small picture per look: this chat when it's busy, over the video (or our poster), cut to the panel. */
  let pending = 0;
  function thumbs() {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(() => {
      const chat = S.chat;
      if (!chat?.messages?.length) return;
      const times = chat.messages.map((/** @type {any} */ m) => m.t).sort((/** @type {number} */ a, /** @type {number} */ b) => a - b);
      const t = times[Math.min(20, times.length - 1)] + 1;
      const v = p.video, src = v.readyState >= 2 && !v.seeking ? v : poster.complete && poster.naturalWidth ? poster : null;
      const big = new OffscreenCanvas(RW, RH), bg = /** @type {OffscreenCanvasRenderingContext2D} */ (big.getContext('2d'));
      const b = boxOf(THUMB, RW, RH), pad = 12, sw = (b.x1 - b.x0) * RW + 2 * pad, sh = (sw * TH) / TW;
      for (const cv of /** @type {HTMLCanvasElement[]} */ ($$('[data-thumb]', grid))) {
        bg.fillStyle = '#000'; bg.fillRect(0, 0, RW, RH);
        if (src) bg.drawImage(src, 0, 0, RW, RH);
        const ov = new ChatOverlay(chat, { ...applySkin(drawnOverlay(), cv.dataset.thumb || 'replay'), ...THUMB });
        ov.resize(RW, RH);
        ov.draw(bg, t);
        ov.destroy();
        /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d')).drawImage(big, b.x0 * RW - pad, b.y0 * RH - pad, sw, sh, 0, 0, TW, TH);
      }
    });
  }
  poster.addEventListener('load', thumbs);

  // ---- where it sits
  const chips = $('[data-placements]', box);
  chips.replaceChildren(...PLACEMENTS.map((pl) => h('button.pick', { type: 'button', 'aria-pressed': 'false', dataset: { place: pl.id }, onclick: () => {
    const before = { ...S.overlay };
    S.overlay = { ...S.overlay, ...pl.o, layout: pl.id === 'upright' ? 'portrait' : 'auto' };
    persist(); emit('overlay');
    note(`${pl.name}. Your look and colours stay.`, { undo: () => { S.overlay = before; persist(); emit('overlay'); } });
  } }, pl.name)));
  const side = choice({ legend: 'Side', name: 'mk-side', options: [['left', 'Left'], ['right', 'Right']], value: S.overlay.side, onPick: (v) => { S.overlay = { ...S.overlay, side: v }; persist(); emit('overlay'); } });
  $('[data-side]', box).replaceChildren(side.wrap);

  function paint() {
    $$(`input[name="${group('mk-skin')}"]`, grid).forEach((r) => { r.checked = r.value === S.overlay.skin; });
    const o = S.overlay;
    $$('[data-place]', chips).forEach((b) => {
      const pl = PLACEMENTS.find((x) => x.id === b.dataset.place);
      const on = !!pl && Object.entries(pl.o).every(([k, v]) => Math.abs(+o[k] - +v) < 1e-6 || o[k] === v);
      b.setAttribute('aria-pressed', String(on));
    });
    side.set(o.side);
  }
  on('overlay', (why) => { paint(); if (why !== 'place') thumbs(); }); // moving it doesn't change the pictures
  on('chat', thumbs);
  p.video.addEventListener('loadeddata', thumbs);
  p.video.addEventListener('seeked', thumbs, { once: true });
  paint();

  const drag = lookDrag(root, { p, open });
  lookMine(root, { video: p.video });

  // a look picked on another face (Home's clip) or asked for in the address: once, with Undo
  const asked = carry.get().skin;
  if (isSkin(asked) && asked !== S.overlay.skin) setSkin(asked, ', as you picked it');
  return { thumbs, stop: () => { cancelAnimationFrame(pending); drag.stop(); } };
}
