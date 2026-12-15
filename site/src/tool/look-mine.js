// @ts-check
// Making the look yours: "Match my video" (the colours of a few of your video's own frames, as a look whose text
// and names always read; "Mix again" goes round other ways to use them, and each colour can be picked for the
// names), and your own looks: save the look by name and use it again on your next video. Signed in, they're kept on
// the account (src/lib/looks.js, server/app/looks.py), so they follow you to every device; signed out, in this
// browser, and the page says which. After sign-in the browser's looks are offered to the account once.

import { S, emit, on, persist } from './store.js';
import { DEFAULT_OVERLAY } from '../components/chat/skins.js';
import { palette, lookFrom, namesOn } from '../components/chat/palette.js';
import { saved } from './room.js';
import { $, h, note, say, errText } from './ui.js';

export const MAX_LOOKS = 12;
const NAME_MAX = 30;
/** What a saved look leaves out: the label's text and size are never yours to keep (the plan decides the size), and
 *  the frame rate is the export's, not the look's. */
const NOT_KEPT = ['label', 'label_scale', 'fps'];

/** @typedef {{ name: string, o: Record<string, any>, at: number }} Look */

/** The look as it's kept. @param {Record<string, any>} o */
export const keepable = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !NOT_KEPT.includes(k) && k in DEFAULT_OVERLAY));
/** Is this overlay that saved look? @param {Record<string, any>} o @param {Look} l */
export const isLook = (o, l) => Object.entries({ ...keepable(DEFAULT_OVERLAY), ...l.o }).every(([k, v]) => o[k] === v);
/**
 * Saving a look by name: a name already there is replaced (case aside), the newest first, at most MAX_LOOKS.
 * @param {Look[]} list @param {string} name @param {Record<string, any>} o @param {number} [at]
 * @returns {{ list: Look[], replaced: boolean }}
 */
export function saveLook(list, name, o, at = Date.now()) {
  const n = name.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
  if (!n) throw new Error('Give the look a name.');
  const rest = list.filter((l) => l.name.toLowerCase() !== n.toLowerCase());
  return { list: [{ name: n, o: keepable(o), at }, ...rest].slice(0, MAX_LOOKS), replaced: rest.length < list.length };
}
/** The saved looks, whatever the browser had (bad entries are dropped). @returns {Look[]} */
export function readLooks() {
  const raw = saved.get('looks');
  return (Array.isArray(raw) ? raw : []).filter((l) => l && typeof l.name === 'string' && l.name && l.o && typeof l.o === 'object')
    .map((l) => ({ name: String(l.name).slice(0, NAME_MAX), o: keepable(l.o), at: +l.at || 0 })).slice(0, MAX_LOOKS);
}

/** One browser look, as the account offer remembers it. @param {Look} l */
export const lookId = (l) => `${l.name.toLowerCase()}|${l.at}`;
/**
 * The browser's looks to offer the account: not offered to it before, and not a look it already has.
 * @param {Look[]} browser @param {Look[]} account @param {string[]} offered lookId()s
 */
export const toOffer = (browser, account, offered) =>
  browser.filter((b) => !offered.includes(lookId(b)) && !account.some((a) => isLook({ ...DEFAULT_OVERLAY, ...a.o }, b)));
/**
 * What stays in the browser after the import: only the looks the account had no room for.
 * @param {Look[]} browser @param {Look[]} sent @param {string[]} results the server's, one per look sent
 */
export const leftAfter = (browser, sent, results) => {
  const moved = new Set(sent.filter((_, i) => results[i] !== 'no_room').map(lookId));
  return browser.filter((l) => !moved.has(lookId(l)));
};
/** @param {number} n */
const looksWord = (n) => `${n} look${n === 1 ? '' : 's'}`;

/** The colour the names sit on, as the renderer works it out (overlay.js resize). @param {Record<string, any>} o */
const ground = (o) => (o.bubbles && o.bubble_opacity > 0.5 ? o.bubble_color : o.opacity > 0.5 ? o.panel_color : '#141414');

/**
 * Reads a few frames of the video at src, small, from a second copy of it (the preview keeps playing).
 * @param {string} src @param {number} [n] @returns {Promise<Uint8ClampedArray>}
 */
export async function framePixels(src, n = 6) {
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = src;
  const once = (/** @type {string} */ ev) => new Promise((ok, bad) => {
    const t = setTimeout(() => bad(new Error("Couldn't read your video's frames.")), 10000);
    v.addEventListener(ev, () => { clearTimeout(t); ok(undefined); }, { once: true });
    v.addEventListener('error', () => { clearTimeout(t); bad(new Error("Couldn't read your video's frames.")); }, { once: true });
  });
  try {
    await once('loadeddata');
    const W = 96, H = 54, g = /** @type {OffscreenCanvasRenderingContext2D} */ (new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true }));
    const out = new Uint8ClampedArray(W * H * 4 * n), dur = Number.isFinite(v.duration) ? v.duration : 0;
    for (let i = 0; i < n; i++) {
      const t = dur * (0.05 + (0.9 * (i + 0.5)) / n);
      if (Math.abs(v.currentTime - t) > 0.05) { const seen = once('seeked'); v.currentTime = t; await seen; }
      g.drawImage(v, 0, 0, W, H);
      out.set(g.getImageData(0, 0, W, H).data, i * W * H * 4);
    }
    return out;
  } finally { v.removeAttribute('src'); v.load(); }
}

/** @param {HTMLElement} root the Make face @param {{ video: HTMLVideoElement }} o the preview's video */
export function lookMine(root, { video }) {
  const box = $('#step-3', root);
  /** @param {Record<string, any>} before @param {string} text */
  const undoable = (before, text) => { persist(); emit('overlay'); note(text, { undo: () => { S.overlay = before; persist(); emit('overlay'); } }); };

  // ---- Match my video
  const go = /** @type {HTMLButtonElement} */ ($('[data-match]', box)), again = $('[data-match-again]', box);
  const sw = $('[data-swatches]', box), sayMatch = $('[data-match-say]', box);
  /** @type {{ src: string, pal: import('../components/chat/palette.js').Swatch[] } | null} */ let got = null;
  let mix = 0;
  function useMix() {
    if (!got) return;
    const before = { ...S.overlay }, { patch } = lookFrom(got.pal, mix);
    S.overlay = { ...S.overlay, ...patch };
    undoable(before, 'Matched to your video. Mix again for another way.');
  }
  function paintSwatches() {
    sw.hidden = !got;
    if (!got) return;
    const names = S.overlay.name_colors;
    sw.replaceChildren(...got.pal.map((c) => h('button.mk-swatch', {
      type: 'button', style: { background: c.hex }, title: c.hex, 'aria-label': `Names in ${c.hex}`,
      'aria-pressed': String(namesOn(c.hex, ground(S.overlay)) === names),
      onclick: () => { const before = { ...S.overlay }; S.overlay = { ...S.overlay, name_colors: namesOn(c.hex, ground(S.overlay)) }; undoable(before, `Names in ${c.hex}, made readable on the panel.`); },
    })));
  }
  go.addEventListener('click', async () => {
    const src = video.currentSrc || video.src;
    if (!src) { note('Pick a video first (step 1).', { kind: 'warn' }); return; }
    go.disabled = true; sayMatch.textContent = 'Looking at your video.';
    try {
      if (got?.src !== src) { got = { src, pal: palette(await framePixels(src), 6) }; mix = 0; }
      if (!got.pal.length) throw new Error("Couldn't find any colours in your video.");
      useMix();
      sayMatch.textContent = 'These are your video\'s colours. Pick one for the names, or mix again.';
      again.hidden = false;
    } catch (e) { got = null; sayMatch.textContent = errText(e); paintSwatches(); } finally { go.disabled = false; }
  });
  again.addEventListener('click', () => { mix++; useMix(); });
  on('video', (why) => { if (why !== 'meta' && got) { got = null; again.hidden = true; paintSwatches(); sayMatch.textContent = 'A new video: match it again for its colours.'; } });

  // ---- your looks: on the account when signed in, else in this browser
  const list = $('[data-mine-list]', box), form = /** @type {HTMLFormElement} */ ($('[data-mine-save]', box));
  const name = /** @type {HTMLInputElement} */ ($('#mk-mine-name', form)), where = $('[data-mine-where]', box);
  const offerBox = h('div.mk-mine-offer', { role: 'group', 'aria-label': 'Looks from this browser', hidden: true });
  list.before(offerBox);
  /** where they're kept: the account's list when it answered (for: whose), else the browser's @type {{ account: boolean, looks: Look[], why: string, for: string }} */
  const at = { account: false, looks: readLooks(), why: '', for: '' };
  /** @param {Look[]} looks */
  const writeBrowser = (looks) => saved.set('looks', looks);
  const uid = () => String(S.me?.user?.id ?? '');
  /** @returns {Record<string, string[]>} */
  const offeredAll = () => { const o = saved.get('looks_offered'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; };
  /** @param {Look[]} looks */
  const markOffered = (looks) => { const all = offeredAll(); all[uid()] = [...new Set([...(all[uid()] || []), ...looks.map(lookId)])].slice(-60); saved.set('looks_offered', all); };
  /** The server's answer, kept. @param {{ looks: Look[] }} d */
  const fromAccount = (d) => { at.looks = d.looks; paintLooks(); };

  function paintWhere() {
    where.textContent = at.account
      ? (S.demo ? 'Kept on the demo account, in this browser.' : 'Kept on your account. They follow you to any device you sign in on.')
      : at.why || 'Kept in this browser only. Sign in and they\'re kept on your account, on any device.';
  }
  function paintLooks() {
    if (!at.account) at.looks = readLooks();
    list.replaceChildren(...at.looks.map((l) => {
      const o = { ...DEFAULT_OVERLAY, ...l.o }, nc = typeof o.name_colors === 'string' && o.name_colors.startsWith('#') ? o.name_colors : o.text_color;
      return h('li', null,
        h('button.mk-btn.sm.mk-mine-use', { type: 'button', 'aria-pressed': String(isLook(S.overlay, l)), onclick: () => use(l) },
          h('span.mk-mine-chip', { 'aria-hidden': 'true', style: { background: o.opacity > 0 ? o.panel_color : o.bubble_color, color: nc } }, 'Aa'), h('span', null, l.name)),
        h('button.mk-btn.sm.mk-mine-del', { type: 'button', 'aria-label': `Delete ${l.name}`, onclick: () => del(l) }, '×'));
    }));
    paintWhere();
  }
  /** The browser's looks, offered to the account once ("Keep these 3 looks on your account?"). */
  function offer() {
    const browser = readLooks(), these = at.account && !S.demo ? toOffer(browser, at.looks, offeredAll()[uid()] || []).slice(0, MAX_LOOKS) : [];
    offerBox.hidden = !these.length;
    if (!these.length) { offerBox.replaceChildren(); return; }
    const yes = h('button.mk-btn.sm', { type: 'button', onclick: () => keep(these, browser) }, 'Keep them');
    const no = h('button.mk-btn.sm', { type: 'button', onclick: () => { markOffered(these); offer(); note('They stay in this browser only.'); } }, 'No thanks');
    offerBox.replaceChildren(
      h('p.small', null, h('b', null, `Keep ${these.length === 1 ? 'this look' : `these ${these.length} looks`} on your account?`),
        ` From this browser, saved while signed out: ${these.map((l) => l.name).join(', ')}.`),
      h('p.mk-row', null, yes, ' ', no));
  }
  /** @param {Look[]} these @param {Look[]} browser */
  async function keep(these, browser) {
    for (const b of offerBox.querySelectorAll('button')) /** @type {HTMLButtonElement} */ (b).disabled = true;
    try {
      const d = await S.api.importLooks(these.map((l) => ({ name: l.name, o: l.o, at: Math.floor(l.at / 1000) })));
      markOffered(these); writeBrowser(leftAfter(browser, these, d.results)); fromAccount(d);
      const added = d.results.filter((/** @type {string} */ r) => r === 'added').length, full = d.results.filter((/** @type {string} */ r) => r === 'no_room').length;
      note([added ? `${looksWord(added)} kept on your account.` : 'Your account already had them.',
        full ? `${looksWord(full)} didn't fit (${MAX_LOOKS} at most) and stay in this browser.` : ''].filter(Boolean).join(' '), { kind: full ? 'warn' : 'ok' });
    } catch (e) { note(`Couldn't keep them on your account: ${errText(e)}`, { kind: 'warn' }); }
    offer();
  }
  /** Signed in: the account's looks (and the offer); signed out, or the account didn't answer: the browser's. */
  async function load() {
    const who = uid();
    if (!S.me) { Object.assign(at, { account: false, why: '', for: '' }); paintLooks(); offer(); return; }
    if (at.account && at.for === who) return; // the minutes changed, not who's signed in
    try {
      const d = await S.api.looks();
      if (who !== uid()) return; // signed out or in as someone else meanwhile
      Object.assign(at, { account: true, why: '', for: who }); fromAccount(d);
    } catch {
      Object.assign(at, { account: false, why: 'Couldn\'t reach your account\'s looks, so these are this browser\'s.', for: '' }); paintLooks();
    }
    offer();
  }
  /** @param {Look} l */
  function use(l) {
    const before = { ...S.overlay };
    S.overlay = { ...DEFAULT_OVERLAY, ...l.o };
    undoable(before, `${l.name} is on: its colours, size and where it sits.`);
  }
  /** @param {Look} l */
  async function del(l) {
    if (at.account) {
      try { fromAccount(await S.api.deleteLook(l.name)); } catch (e) { note(`Couldn't delete it: ${errText(e)}`, { kind: 'warn' }); return; }
      note(`${l.name} deleted.`, { undo: async () => { try { fromAccount(await S.api.putLook(l.name, l.o, l.at)); } catch (e) { note(`Couldn't put it back: ${errText(e)}`, { kind: 'warn' }); } } });
      return;
    }
    const all = readLooks();
    writeBrowser(all.filter((x) => x.name !== l.name)); paintLooks();
    note(`${l.name} deleted.`, { undo: () => { writeBrowser(all); paintLooks(); } });
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const { list: looks, replaced } = saveLook(readLooks(), name.value, S.overlay); // the name's rules, and the browser's list
      const n = /** @type {Look} */ (looks[0]).name;
      if (at.account) {
        const d = await S.api.putLook(n, keepable(S.overlay));
        fromAccount(d);
        note(d.replaced ? `${d.saved} updated.` : `${d.saved} saved on your account.${d.dropped ? ` ${d.dropped}, the oldest, made room.` : ''}`);
      } else {
        const dropped = readLooks().length === MAX_LOOKS && !replaced ? readLooks().at(-1)?.name : null;
        writeBrowser(looks); paintLooks();
        if (!readLooks().some((l) => l.name === n)) throw new Error("This browser won't keep it (its storage is off or full).");
        note(replaced ? `${n} updated.` : `${n} saved in this browser. It's in Your looks on your next video too.${dropped ? ` ${dropped}, the oldest, made room.` : ''}`);
      }
      say(`${n} saved.`);
      name.value = '';
    } catch (x) { note(errText(x), { kind: 'warn' }); }
  });
  on('me', load);
  on('overlay', (why) => { if (why !== 'place') { paintLooks(); paintSwatches(); } });
  paintLooks();
  if (S.me) load();
}
