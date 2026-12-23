// @ts-check
// The watch page (/w/{slug}): the creator's YouTube video with the AI chat replaying in sync, beside it (like a
// YouTube chat replay) or over it. Nothing is rendered or uploaded: ChatOverlay.draw(ctx, t) is a pure function of
// t, so each frame just draws the current time. Under it: the hype map, who's in the chat for real (with a share
// card for each, and the whole list as a YouTube comment), and the chat as text for screen readers. ?t= opens at a moment; ?demo=1 is the layout demo;
// ?debug=1 on a local dev host hands the clock to the console. Everything user-supplied reaches the page as text.

import { browserApi, createApi, ApiError } from '../../lib/api.js';
import { ChatOverlay } from '../chat/overlay.js';
import { h, $, fill, announce, clock, shoutField } from '../account/ui.js';
import { shoutout } from '../../lib/shoutout.js';
import { avatar } from './avatar.js';
import { parseStart } from './hype.js';
import { hypeMap } from './hypemap.js';
import { createPlayer } from './player.js';
import { drawCard } from './card.js';

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const TEXT_MAX = 12;
const phone = () => matchMedia('(max-width: 900px)').matches;

/** The page's slug, from /w/{slug} or ?s=. */
function slugFromUrl() {
  const m = location.pathname.match(/^\/w\/([a-z0-9]{10})\/?$/);
  return m ? m[1] : (new URLSearchParams(location.search).get('s') || '').match(/^[a-z0-9]{10}$/)?.[0] || '';
}

/** @param {HTMLElement} el  the face */
export function mountWatch(el) {
  const qs = new URLSearchParams(location.search), slug = slugFromUrl(), START = parseStart(qs.get('t'));
  const { demo } = browserApi();
  let gone = false, raf = 0, dirty = true;
  /** @type {(() => void)[]} */ const stops = [];
  const show = (/** @type {string} */ part) => { for (const p of ['loading', 'missing', 'page']) $(el, `[data-${p}]`).hidden = p !== part; };
  const missing = (msg = "This page doesn't exist or the creator unpublished it.") => { show('missing'); $(el, '[data-missing-text]').textContent = msg; document.title = 'Not found · AI Slop Livechat'; };

  (async () => {
    /** @type {any} */ let d;
    try {
      if (slug) d = await createApi({ demo: false }).publicWatch(slug); // a real page is never the demo
      else if (demo) d = await browserApi().api.publicWatch('demo');
      else return missing();
    } catch (e) {
      if (gone) return;
      return e instanceof ApiError && e.status === 404 ? missing() : missing(`Couldn't load this page. ${e instanceof ApiError ? e.friendly : 'Try again in a moment.'}`);
    }
    if (gone) return;
    if (!YT_ID.test(d.youtube_id || '')) return missing("This page's video link is broken.");
    if (!slug && qs.get('layout') === 'overlay') d.layout = 'overlay';
    start(d);
  })();

  /** @param {any} d */
  function start(d) {
    show('page');
    const offset = Number.isFinite(d.offset_s) ? d.offset_s : 0;
    const msgs = [...(d.chat?.messages || [])].filter((m) => typeof m.t === 'number').sort((a, b) => a.t - b.t);
    /** @type {Record<string, string>} */ const roles = Object.fromEntries((d.chat?.crowd || []).map((/** @type {any} */ u) => [u.name, u.role]));
    const fmt = (/** @type {number} */ t) => clock(Math.max(0, t + offset)); // chat time -> the video's clock
    const ytUrl = `https://www.youtube.com/watch?v=${d.youtube_id}${START ? `&t=${START}s` : ''}`;

    // ---- the chrome
    const title = (d.title || '').trim() || (d.creator ? `${d.creator.display_name || d.creator.handle}'s video` : 'Watch with AI chat');
    $(el, '[data-title]').textContent = title;
    if (slug) document.title = `${title} · watch with AI chat`;
    $(el, '[data-demo]').hidden = !d.demo;
    const yt = /** @type {HTMLAnchorElement} */ ($(el, '[data-yt]')); yt.href = ytUrl; yt.hidden = false;
    const made = /^\/(\?ref=[a-z2-9]{8})?$/.test(d.made_with_url || '') ? d.made_with_url : '/';
    for (const a of el.querySelectorAll('[data-made], [data-try]')) /** @type {HTMLAnchorElement} */ (a).href = made; // with the creator's referral code
    const c = d.creator;
    if (c && /^[a-z0-9_-]{3,30}$/.test(c.handle || '')) {
      const link = /** @type {HTMLAnchorElement} */ ($(el, '[data-creator]'));
      link.href = `/c/${c.handle}${d.demo ? `?demo=1` : ''}`; link.hidden = false;
      fill(link, avatar(c), h('span', {}, h('b', {}, c.display_name || c.handle), h('span', { class: 'small' }, ` @${c.handle}`)));
      if (c.dropbox_open) { const drop = /** @type {HTMLAnchorElement} */ ($(el, '[data-drop]')); drop.href = link.href; drop.hidden = false; }
    }

    // ---- the two chats: a side panel, and over the video as the creator placed it
    const look = { ...(d.overlay || {}), label: 'AI SLOP LIVECHAT' }; // the label is never optional
    const side = new ChatOverlay(d.chat, { ...look, layout: 'landscape', side: 'left', width: 1, top: 0, bottom: 1, margin: 0, radius: 0 });
    const over = new ChatOverlay(d.chat, look);
    const baseScale = Math.min(1.3, Math.max(0.8, Number(look.font_scale) || 1));
    let sideScale = baseScale;
    const sideCv = /** @type {HTMLCanvasElement} */ ($(el, '[data-side] canvas')), overCv = /** @type {HTMLCanvasElement} */ ($(el, '[data-over]'));
    const stage = $(el, '[data-stage]'), box = $(el, '[data-player-box]'), sideBox = $(el, '[data-side]');
    let overMode = d.layout === 'overlay';
    const toggle = /** @type {HTMLInputElement} */ ($(el, '[data-over-toggle]'));
    toggle.checked = overMode;
    /** @param {HTMLCanvasElement} cv @param {HTMLElement} b */
    const fit = (cv, b) => {
      const dpr = Math.min(2, devicePixelRatio || 1), r = b.getBoundingClientRect();
      const W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr));
      if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
      return { W, H, dpr };
    };
    const sizeAll = () => {
      if (!sideBox.hidden) {
        const { W, H, dpr } = fit(sideCv, sideBox);
        side.o.font_scale = (phone() ? 13.5 : 14) * sideScale * dpr * 1080 / ((side.o.text_size || 21) * Math.min(W, H)); // about 14 CSS px whatever the column
        side.resize(W, H, true);
      }
      if (!overCv.hidden) { const { W, H } = fit(overCv, box); over.resize(W, H, true); }
      dirty = true;
    };
    const applyMode = () => {
      const on = overMode && !phone(); // phones always get the chat below the player
      stage.classList.toggle('ov', on); sideBox.hidden = on; overCv.hidden = !on;
      requestAnimationFrame(sizeAll);
    };
    toggle.addEventListener('change', () => { overMode = toggle.checked; applyMode(); });
    const size = /** @type {HTMLInputElement} */ ($(el, '[data-chat-size]')), sizeOut = $(el, '[data-chat-size-out]');
    const setSize = () => { sideScale = baseScale * (+size.value / 100); sizeOut.textContent = `${size.value}%`; sizeAll(); };
    size.addEventListener('input', setSize);
    try { const v = localStorage.getItem('slop_watch_size'); if (v && +v >= 70 && +v <= 160) { size.value = v; setSize(); } } catch { /* not remembered */ }
    size.addEventListener('change', () => { try { localStorage.setItem('slop_watch_size', size.value); } catch { /* not remembered */ } });
    const mq = matchMedia('(max-width: 900px)');
    mq.addEventListener('change', applyMode); stops.push(() => mq.removeEventListener('change', applyMode));
    for (const ov of [side, over]) ov.ready().then(sizeAll);
    const ro = new ResizeObserver(sizeAll); ro.observe(sideBox); ro.observe(box); stops.push(() => ro.disconnect());
    applyMode();

    // ---- the chat as text: the canvas's twin, the last few lines up to now while it's open
    const X = { open: false, shown: -1, at: 0 };
    const details = /** @type {HTMLDetailsElement} */ ($(el, '[data-text]')), list = $(el, '[data-text-list]'), live = /** @type {HTMLInputElement} */ ($(el, '[data-text-live]'));
    details.addEventListener('toggle', () => { X.open = details.open; X.shown = -1; X.at = 0; });
    live.addEventListener('change', () => { if (live.checked) { list.setAttribute('aria-live', 'polite'); list.setAttribute('aria-relevant', 'additions'); } else { list.removeAttribute('aria-live'); list.removeAttribute('aria-relevant'); } });
    const lastAt = (/** @type {number} */ t) => { let lo = 0, hi = msgs.length - 1, a = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (msgs[mid].t <= t) { a = mid; lo = mid + 1; } else hi = mid - 1; } return a; };
    const isReal = (/** @type {any} */ m) => m.kind === 'real' || roles[m.user] === 'real';
    const item = (/** @type {any} */ m) => h('li', { class: isReal(m) ? 'real' : null }, h('time', {}, fmt(m.t)), ' ',
      h('b', {}, isReal(m) ? `${m.user} ✅` : roles[m.user] === 'creator' ? `${m.user} (creator)` : m.user), h('span', { class: 'vh' }, ':'), ` ${m.text}`, isReal(m) ? ' (real viewer)' : '');
    const updateText = (/** @type {number} */ t) => {
      if (!X.open) return;
      const now = performance.now();
      if (now - X.at < 250) return;
      X.at = now;
      const i = lastAt(t);
      if (i === X.shown) return;
      if (X.shown < 0 || i < X.shown || i - X.shown > TEXT_MAX) { // a seek: rebuild quietly, don't read a dozen old lines out
        const a = list.getAttribute('aria-live');
        if (a) list.removeAttribute('aria-live');
        fill(list, msgs.slice(Math.max(0, i - TEXT_MAX + 1), i + 1).map(item));
        if (a) requestAnimationFrame(() => list.setAttribute('aria-live', a));
      } else {
        for (let k = X.shown + 1; k <= i; k++) list.append(item(msgs[k]));
        while (list.children.length > TEXT_MAX) /** @type {Element} */ (list.firstElementChild).remove();
      }
      X.shown = i;
      $(el, '[data-text-empty]').hidden = i >= 0;
      list.scrollTop = list.scrollHeight;
    };

    // ---- the player and the frame loop
    const P = createPlayer(/** @type {HTMLElement} */ ($(el, '[data-player]')), { videoId: d.youtube_id, start: START, title,
      onChange: () => { dirty = true; },
      onError: (msg) => { box.append(h('div', { class: 'perr' }, h('p', {}, msg), h('a', { class: 'pick', href: ytUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Open on YouTube'))); } });
    const jump = (/** @type {number} */ at, /** @type {string} */ say = '') => { P.seek(Math.max(0, at + offset)); if (say) announce(say); };
    const H = hypeMap($(el, '[data-hype]'), d.chat, { fmt, jump });
    const drawn = { side: NaN, over: NaN };
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const t = P.now() - offset;
      if (!sideBox.hidden && (dirty || t !== drawn.side)) { const g = /** @type {CanvasRenderingContext2D} */ (sideCv.getContext('2d')); g.clearRect(0, 0, sideCv.width, sideCv.height); side.draw(g, t); drawn.side = t; }
      if (!overCv.hidden && (dirty || t !== drawn.over)) { const g = /** @type {CanvasRenderingContext2D} */ (overCv.getContext('2d')); g.clearRect(0, 0, overCv.width, overCv.height); over.draw(g, t); drawn.over = t; }
      dirty = false;
      updateText(t);
      H?.update(t, P.clock.playing);
      const note = t < 0 ? `Chat starts at ${clock(offset)}` : '';
      const sync = $(el, '[data-sync]'); if (sync.textContent !== note) sync.textContent = note;
      const first = msgs[0], empty = $(el, '[data-empty]');
      const wait = !first ? (P.clock.started ? '' : 'Chat starts when you press play') : t >= first.t ? '' : P.clock.started ? `Chat starts at ${fmt(first.t)}` : 'Chat starts when you press play';
      if (wait && empty.textContent !== wait) empty.textContent = wait;
      if (empty.hidden !== !wait) empty.hidden = !wait;
    };
    raf = requestAnimationFrame(tick);
    stops.push(() => { cancelAnimationFrame(raf); side.destroy?.(); over.destroy?.(); });

    // ---- in this chat for real, and the share card
    const reals = msgs.filter(isReal);
    if (reals.length) {
      const dlg = /** @type {HTMLDialogElement} */ ($(el, '[data-card-dlg]')), img = /** @type {HTMLImageElement} */ ($(el, '[data-card-img]'));
      const note = $(el, '[data-card-note]'), wait = $(el, '[data-card-wait]'), share = /** @type {HTMLButtonElement} */ ($(el, '[data-card-share]')), save = /** @type {HTMLAnchorElement} */ ($(el, '[data-card-save]'));
      const C = { url: '', src: '', file: /** @type {File | null} */ (null), from: /** @type {HTMLElement | null} */ (null), seq: 0 };
      const link = (/** @type {number} */ at) => { const t = Math.max(0, Math.floor(at + offset)); return slug ? `${location.origin}/w/${slug}${t ? `?t=${t}` : ''}` : `${location.origin}${location.pathname}?demo=1${t ? `&t=${t}` : ''}`; };
      const open = async (/** @type {any} */ m, /** @type {HTMLElement} */ from) => {
        const lead = Math.max(0, m.t - 2), seq = ++C.seq; // a 2 s lead-in, so the line arrives on screen
        jump(lead);
        C.from = from; C.url = link(lead);
        share.hidden = typeof navigator.share !== 'function';
        note.textContent = ''; img.hidden = true; wait.hidden = false; wait.textContent = 'Making your card...';
        if (!dlg.open) dlg.showModal();
        (share.hidden ? save : share).focus();
        let blob = null;
        try { blob = await drawCard(d, m, { msgs, roles, title, at: fmt(lead), url: C.url, ChatOverlay }); } catch (e) { console.warn(e); }
        if (seq !== C.seq) return;
        if (!blob) { wait.textContent = "Couldn't make the card on this device. Copy link still works: it opens the video at your moment."; return; }
        if (C.src) URL.revokeObjectURL(C.src);
        C.src = URL.createObjectURL(blob);
        C.file = new File([blob], `in-the-chat-${m.user.replace(/[^\w.-]+/g, '_')}.png`, { type: 'image/png' });
        img.src = C.src;
        img.alt = `Share card: ${m.user} ✅ “${m.text}”, in ${c ? `${c.display_name || c.handle}'s` : 'this'} video at ${fmt(lead)}. Labelled AI SLOP LIVECHAT: AI chat, real ✅ comment.`;
        save.href = C.src; save.download = C.file.name;
        wait.hidden = true; img.hidden = false;
      };
      fill($(el, '[data-credits-text]'), `${reals.length === 1 ? '1 viewer comment' : `${reals.length} viewer comments`} made it in. Yours? Tap it to jump there and get your card.`);
      fill($(el, '[data-credits-list]'), reals.map((m) => h('li', {}, h('button', { type: 'button', class: 'pick', onclick: (/** @type {Event} */ e) => open(m, /** @type {HTMLElement} */ (e.currentTarget)) },
        h('b', {}, m.user), ' ✅ ', h('time', {}, fmt(m.t)), h('span', { class: 'vh' }, `: “${m.text}”. Jump there and make a share card`)))));
      $(el, '[data-credits-shout]').append(shoutField(shoutout(d.chat, { offset }).text, { id: 'w-shout', label: 'Every real comment here, with its moment',
        note: 'For the creator to pin under the video. On YouTube each time becomes a link to its moment.' }));
      $(el, '[data-credits]').hidden = false;
      $(el, '[data-card-x]').addEventListener('click', () => dlg.close());
      dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // a tap on the backdrop
      dlg.addEventListener('close', () => C.from?.focus());
      share.addEventListener('click', async () => {
        const t = 'I made it into the chat', files = C.file && navigator.canShare?.({ files: [C.file] }) ? [C.file] : null;
        try { await navigator.share(files ? { files, title: t, url: C.url } : { title: t, url: C.url }); }
        catch (e) { if (/** @type {any} */ (e)?.name !== 'AbortError') note.textContent = "Couldn't open sharing here. Use Save image or Copy link."; }
      });
      save.addEventListener('click', (e) => { if (!C.file) e.preventDefault(); });
      $(el, '[data-card-copy]').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(C.url); note.textContent = 'Link copied. It opens the video at your moment.'; } catch { note.textContent = `Copy this link: ${C.url}`; }
      });
      stops.push(() => { if (C.src) URL.revokeObjectURL(C.src); });
    }

    // ?debug=1 on a local dev host: the player and the chat clock for checking sync from the console (not a user feature)
    if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) && qs.get('debug') === '1')
      Object.assign(window, { __watch: { player: P.player, chatTime: () => P.clock.shown - offset, clock: P.clock } });
  }

  return () => { gone = true; stops.forEach((s) => s()); };
}
