// @ts-check
// Easy setup: the first-time questions, inside Make (the old /start/ wizard, every part of it kept). Seven
// screens, one thing each, all skippable: sign in, what you make, your channel, your community, your bio link,
// your first chat, done. Progress is saved on the server (GET/PUT /api/setup), so it picks up on any device.
// #setup-<step> opens it at that screen; Back and Forward work. Finishing lands on step 1 with your pick in.

import { S, emit } from '../store.js';
import { CONTENT_PRESETS, LOCKED } from '../words.js';
import { $, h, note, say, errText, download, group } from '../ui.js';
import { qrMatrix } from './qr.js';
import { signInForm } from '../../components/account/signin.js';
import { backHere } from '../route.js';
import offer from '../../content/offer.json';

const STEPS = [['account', 'Sign in'], ['make', 'What you make'], ['channel', 'Your channel'], ['community', 'Your community'], ['biolink', 'Bio link'], ['first', 'First chat'], ['done', 'Done']];
const COUNTED = STEPS.length - 1;

/** @param {HTMLElement} root @param {{ preset: (id: string) => void, useSample: () => void, pickFile: () => void, go: (n: number) => void }} make */
export function setup(root, make) {
  const dlg = /** @type {HTMLDialogElement} */ ($('[data-setup]', root));
  const body = $('[data-setup-body]', dlg), rail = $('[data-setup-rail]', dlg);
  /** @type {any} */ let W = { state: { done: [], skipped: [] }, facts: null, channel: null, manual: false, handleOk: null };
  let step = 'account';

  const idx = (/** @type {string} */ id) => STEPS.findIndex(([s]) => s === id);
  async function load() {
    if (!S.me) { W.facts = null; return; }
    try { const r = await S.api.setup(); W.state = { done: [], skipped: [], ...r.state }; W.facts = r.facts; } catch { /* the screens still work */ }
  }
  /** @param {Record<string, any>} patch */
  const save = (patch) => { Object.assign(W.state, patch); if (S.me) S.api.saveSetup(patch).catch(() => {}); };
  /** @param {string} id @param {'done' | 'skipped'} how */
  function mark(id, how) {
    const other = how === 'done' ? 'skipped' : 'done';
    save({ [how]: [...new Set([...(W.state[how] || []), id])], [other]: (W.state[other] || []).filter((/** @type {string} */ x) => x !== id), step: id });
  }

  /** @param {string} [at] */
  async function open(at) {
    await load();
    step = at && idx(at) >= 0 ? at : W.state.step && idx(W.state.step) >= 0 && W.state.step !== 'done' ? W.state.step : S.me ? 'make' : 'account';
    if (!dlg.open) dlg.showModal();
    show(step, false);
  }
  /** @param {string} id @param {boolean} [push] */
  function show(id, push = true) {
    step = id;
    if (push && location.hash !== `#setup-${id}`) history.pushState(history.state, '', `#setup-${id}`);
    rail.replaceChildren(...STEPS.map(([s, name], i) => h('li', null, h('a', { href: `#setup-${s}`, 'aria-current': s === id ? 'step' : null,
      onclick: (/** @type {Event} */ e) => { e.preventDefault(); show(s); } }, h('b', null, String(i + 1)), ` ${name}`,
      W.state.done?.includes(s) ? h('small', null, ' done') : W.state.skipped?.includes(s) ? h('small', null, ' skipped') : null))));
    body.replaceChildren(...screens[/** @type {keyof typeof screens} */ (id)]());
    $('[data-setup-back]', dlg).disabled = idx(id) === 0;
    $('[data-setup-skip]', dlg).hidden = id === 'done';
    $('[data-setup-next]', dlg).textContent = id === 'done' ? 'Close' : 'Continue';
    $('[data-setup-n]', dlg).textContent = id === 'done' ? 'All done' : `${idx(id) + 1} of ${COUNTED}`;
    $('h2', body)?.focus();
  }
  const next = () => { if (step === 'done') { finish(); return; } mark(step, 'done'); show(STEPS[idx(step) + 1][0]); };
  $('[data-setup-next]', dlg).addEventListener('click', next);
  $('[data-setup-skip]', dlg).addEventListener('click', () => { mark(step, 'skipped'); show(STEPS[idx(step) + 1][0]); say('Skipped. It stays on the list for later.'); });
  $('[data-setup-back]', dlg).addEventListener('click', () => show(STEPS[Math.max(0, idx(step) - 1)][0]));
  dlg.addEventListener('close', () => { if (location.hash.startsWith('#setup')) history.replaceState(history.state, '', location.pathname + location.search); });
  function finish() { save({ finished: true, step: 'done' }); dlg.close(); make.go(1); emit('me'); }

  const head = (/** @type {string} */ t, /** @type {string} */ sub) => [h('h2', { tabindex: '-1' }, t), sub ? h('p.small', null, sub) : null];
  const needIn = () => (!S.me ? [h('p', null, 'This one needs an account. ', h('button.mk-link', { type: 'button', onclick: () => show('account') }, 'Sign in first'))] : null);
  const profile = () => W.facts?.profile;
  const pageUrl = () => profile()?.page_url ? new URL(profile().page_url, location.origin).href : '';
  /** @param {string} k */
  const allowed = (k) => W.facts?.allowed?.[k] !== false;

  const screens = {
    account: () => S.me ? [...head("You're signed in", `As ${S.me.user?.email}. Your setup is saved to your account.`)]
      : [...head("Let's get you set up", `Five short questions. A free account: ${offer.inline}.`),
        h('button.go.yellow', { type: 'button', onclick: (/** @type {Event} */ e) => { /** @type {HTMLElement} */ (e.target).hidden = true; const f = signIn(); f.hidden = false; $('input', f)?.focus(); } }, 'Sign in or sign up'),
        h('div.kit', { hidden: true, dataset: { stForm: '' } })],
    make: () => [...head('What do you make?', 'It tells the AI what it is watching and puts the chat clear of that game\'s HUD.'),
      h('fieldset.mk-presets', null, h('legend.vh', null, 'What you make'), CONTENT_PRESETS.map((p) => h('label.pick', null,
        h('input', { type: 'radio', name: group('mk-st-preset'), value: p.id, checked: (W.state.preset || S.analysis.preset) === p.id, onchange: () => { save({ preset: p.id }); make.preset(p.id); } }), ` ${p.name}`)))],
    channel: () => needIn() || channel(),
    community: () => needIn() || community(),
    biolink: () => needIn() || biolink(),
    first: () => {
      const p = CONTENT_PRESETS.find((x) => x.id === (W.state.preset || S.analysis.preset)) || CONTENT_PRESETS[0];
      return [...head('Make your first chat', `Our 45 second clip, with ${p.name}'s settings. It takes about a minute.`),
        h('button.go.yellow', { type: 'button', onclick: () => { mark('first', 'done'); make.preset(p.id); make.useSample(); finish(); } }, `Use our clip as ${p.name}`),
        h('p', null, S.me || S.demo ? h('button.mk-link', { type: 'button', onclick: () => { mark('first', 'done'); finish(); make.pickFile(); } }, 'Use my own video instead')
          : h('button.mk-link', { type: 'button', onclick: () => show('account') }, 'Sign in to use your own video'))];
    },
    done: () => {
      const todo = STEPS.slice(0, COUNTED).filter(([s]) => !W.state.done?.includes(s));
      return [...head("You're all set", todo.length ? `${todo.length} left to do whenever you like.` : 'Everything is done.'),
        todo.length ? h('ul.mk-todo', null, todo.map(([s, name]) => h('li', null, `${name} `, h('button.mk-link', { type: 'button', onclick: () => show(s) }, 'Do it now')))) : null,
        h('div.mk-cards2', null,
          h('a.card', { href: '/community/#comments' }, h('b', null, 'Community'), h('span.small', null, ' Look over the comments your viewers send.')),
          h('a.card', { href: '/plugins/' }, h('b', null, 'Plugins'), h('span.small', null, ' Where the chat goes: editors, OBS, YouTube.')),
          h('button.card', { type: 'button', onclick: finish }, h('b', null, 'Make'), h('span.small', null, ' Back to the five steps.'))),
        h('p.small', null, 'The technical side (Discord, webhooks, the command line): ', h('a', { href: '/help/#technical' }, 'technical setup'), '.')];
    },
  };

  /** The site's one sign-in form, into the account screen. */
  /** @type {{ el: HTMLElement, stop: () => void } | null} */ let form = null;
  function signIn() {
    const slot = $('[data-st-form]', body);
    form?.stop();
    form = signInForm({ next: backHere('setup-make'), title: 'Your email' });
    slot.replaceChildren(form.el);
    return slot;
  }

  function channel() {
    const out = [...head('Your channel', 'Paste your YouTube channel link or @handle. It names your drop page and finds your latest video.')];
    const ch = W.channel;
    if (ch && !W.manual) {
      out.push(h('div.card', null, h('p', null, h('b', null, ch.title), ch.handle ? ` @${ch.handle}` : ''),
        ch.latest_video ? h('p.small', null, `Latest video: ${ch.latest_video.title}`) : null,
        h('button.mk-btn.sm', { type: 'button', onclick: () => { W.channel = null; show('channel', false); } }, 'Not you?')));
      out.push(handleFields(ch.handle_suggestion || ch.handle || '', ch.title, ch.handle_alternatives || []));
      return out;
    }
    if (W.manual) {
      out.push(handleFields(profile()?.handle || W.facts?.suggested_handle || '', profile()?.display_name || '', []),
        h('button.mk-link', { type: 'button', onclick: () => { W.manual = false; show('channel', false); } }, 'Look up my channel instead'));
      return out;
    }
    const input = h('input', { type: 'text', id: 'mk-st-ch', maxlength: 200, placeholder: 'youtube.com/@you or @you', required: true });
    const said = h('p.small', { role: 'status' });
    out.push(h('form.mk-row', { onsubmit: async (/** @type {Event} */ e) => {
      e.preventDefault(); said.textContent = 'Looking...';
      try { W.channel = await S.api.youtubeChannel(input.value.trim()); show('channel', false); } catch (x) { said.textContent = errText(x); }
    } }, h('label.vh', { for: 'mk-st-ch' }, 'YouTube link or @handle'), input, h('button.go', { type: 'submit' }, 'Find my channel')), said,
    h('button.mk-link', { type: 'button', onclick: () => { W.manual = true; show('channel', false); } }, 'Type it in by hand'));
    if (profile()) out.push(h('p.small', null, `Your drop page is ${pageUrl()}. `, h('button.mk-link', { type: 'button', onclick: () => { W.manual = true; show('channel', false); } }, 'Change channel')));
    return out;
  }
  /** Display name and handle, with a live check and other names to pick. @param {string} handle @param {string} name @param {string[]} alts */
  function handleFields(handle, name, alts) {
    const nm = h('input', { type: 'text', id: 'mk-st-name', maxlength: 40, value: name }), hd = h('input', { type: 'text', id: 'mk-st-handle', maxlength: 30, value: handle, 'aria-describedby': 'mk-st-hn' });
    const hn = h('p.small', { id: 'mk-st-hn', 'aria-live': 'polite' }), altBox = h('p.mk-row');
    /** @param {string[]} list */
    const showAlts = (list) => altBox.replaceChildren(...(list.length ? [h('span.small', null, 'Or: '), ...list.map((a) => h('button.pick', { type: 'button', onclick: () => { hd.value = a; check(); } }, a))] : []));
    let t = 0;
    const check = () => { clearTimeout(t); t = window.setTimeout(async () => {
      try { const r = await S.api.checkHandle(hd.value.trim()); W.handleOk = r.valid && r.available ? r.handle : null; hn.textContent = r.message || (W.handleOk ? `${location.origin}/c/${r.handle} is free.` : 'Taken.'); showAlts(r.alternatives || []); }
      catch (x) { hn.textContent = errText(x); }
    }, 300); };
    hd.addEventListener('input', check); nm.addEventListener('input', () => { W.name = nm.value; });
    W.name = name; showAlts(alts); if (handle) check();
    return h('div', null, h('p.mk-field', null, h('label', { for: 'mk-st-name' }, 'Display name'), nm),
      h('p.mk-field', null, h('label', { for: 'mk-st-handle' }, 'Your page handle'), hd), hn, altBox);
  }

  function community() {
    const p = profile(), out = [...head('Bring your community', 'Real comments from your viewers, woven into the chat with a ✅. Pick where they come from.')];
    const open = !!p?.dropbox_open;
    out.push(h('p.mk-row', null, h('button.mk-switch', { type: 'button', role: 'switch', 'aria-checked': String(open), disabled: !p, onclick: async () => {
      try { await S.api.saveProfile({ dropbox_open: !open }); await load(); show('community', false); say(open ? 'Drop page closed.' : 'Drop page open.'); } catch (x) { note(errText(x), { kind: 'bad' }); }
    } }, h('span', null, open ? 'On' : 'Off')), h('span', null, h('b', null, 'Drop page'), p ? ' viewers leave a comment on your own page' : ' open it on the next screen first')));
    /** @param {string} k @param {string} name @param {any} action */
    const row = (k, name, action) => h('li', null, h('b', null, name), ' ', allowed(k) ? action : h('span.mk-lockt', null, LOCKED));
    out.push(h('ul.mk-sources', null,
      row('discord', 'Discord', h('span', null, h('button.mk-btn.sm', { type: 'button', onclick: discord }, W.facts?.discord?.linked ? `Linked to ${W.facts.discord.label}` : 'Add to Discord'),
        ' ', h('a', { href: '/community/#integrations' }, 'Link with a code'))),
      row('paste', 'Paste or CSV', h('a', { href: '/community/#integrations' }, 'Open')),
      row('webhook', 'A webhook', h('a', { href: '/community/#integrations' }, 'Open')),
      row('youtube', 'YouTube comments', W.channel?.latest_video && W.channel.can_import ? h('button.mk-btn.sm', { type: 'button', onclick: importLatest }, 'Import comments from your latest video') : h('a', { href: '/community/#integrations' }, 'Open'))));
    if (['discord', 'webhook', 'youtube'].some((k) => !allowed(k))) out.push(h('p.small', null, `Discord, webhooks and YouTube comments come ${LOCKED}: `, h('a', { href: '/pricing/' }, 'see Pricing'), '.'));
    return out;
  }
  async function discord() {
    try {
      const { url } = await S.api.discordOAuthStart('start');
      const u = new URL(url, location.href);
      if (u.origin === location.origin) { discordResult(u.searchParams.get('discord')); await load(); show('community', false); } // the demo answers at once
      else location.href = u.href;
    } catch (x) { note(errText(x), { kind: 'bad' }); }
  }
  async function importLatest() {
    try { const r = await S.api.youtubeImport({ url: W.channel.latest_video.url || `https://www.youtube.com/watch?v=${W.channel.latest_video.id}` }); note(`Imported ${r.added ?? r.fetched ?? 0} comments. They wait in Community for your yes.`); }
    catch (x) { note(errText(x), { kind: 'bad' }); }
  }

  function biolink() {
    const p = profile(), out = [...head('Your bio link', 'One link for your bio and your video descriptions: viewers leave comments there.')];
    if (!p) {
      out.push(h('p', null, `Your page: ${location.origin}/c/${W.handleOk || W.channel?.handle_suggestion || W.facts?.suggested_handle || 'you'}`),
        h('p.mk-row', null, h('button.go.yellow', { type: 'button', onclick: async () => {
          const handle = W.handleOk || W.channel?.handle_suggestion || W.facts?.suggested_handle;
          try { await S.api.saveProfile({ handle, display_name: W.name || W.channel?.title || handle, dropbox_open: true }); await load(); show('biolink', false); say('Your drop page is open.'); } catch (x) { note(errText(x), { kind: 'bad' }); }
        } }, 'Open my drop page'), h('button.mk-link', { type: 'button', onclick: () => show('channel') }, 'Choose a different name')));
      return out;
    }
    const url = pageUrl(), qr = h('canvas', { width: 180, height: 180, role: 'img', 'aria-label': `QR code for ${url}` });
    drawQr(qr, url);
    out.push(h('p.mk-field', null, h('label', { for: 'mk-st-link' }, 'Your link'), h('input', { type: 'text', id: 'mk-st-link', readonly: true, value: url, onfocus: (/** @type {Event} */ e) => /** @type {HTMLInputElement} */ (e.target).select() })),
      h('p.mk-row', null, h('a.mk-btn', { href: url, target: '_blank', rel: 'noopener' }, 'Open your page'),
        h('button.mk-btn', { type: 'button', onclick: () => qr.toBlob((b) => { if (b) { download(b, `drop-page-${p.handle}-qr.png`); say('QR code saved.'); } }) }, 'Save QR')), qr, teaser());
    return out;
  }
  function teaser() {
    const said = h('p.small', { role: 'status' }), t = h('input', { type: 'text', id: 'mk-st-teaser', maxlength: 100, placeholder: 'My next video: a ferris wheel speedrun' });
    return h('form.mk-signin', { onsubmit: async (/** @type {Event} */ e) => {
      e.preventDefault();
      if (!t.value.trim()) return;
      try { await S.api.createPost({ title: t.value.trim(), body: 'Guess what happens. The best guesses go in the chat.', open: true }); said.textContent = 'Posted on your drop page.'; t.value = ''; } catch (x) { said.textContent = errText(x); }
    } }, h('label', { for: 'mk-st-teaser' }, "What's your next video?"), t, h('button.go', { type: 'submit' }, 'Post it'), said);
  }

  /** @param {string | null} r */
  function discordResult(r) {
    if (!r) return;
    note(r === 'linked' ? 'Discord is linked: members can send comments with /slop.' : `Discord didn't link (${r}). Try again from Your community.`, { kind: r === 'linked' ? 'ok' : 'warn' });
  }
  // deep links: #setup-<step>, ?discord= after the Discord install
  const fromHash = () => { const m = /^#setup(?:-(\w+))?$/.exec(location.hash); if (m) open(m[1]); else if (dlg.open) dlg.close(); };
  addEventListener('hashchange', fromHash);
  const q = new URLSearchParams(location.search);
  if (q.get('discord')) { discordResult(q.get('discord')); open('community'); } else fromHash();

  return { open, stop: () => { removeEventListener('hashchange', fromHash); form?.stop(); } };
}

/** @param {HTMLCanvasElement} cv @param {string} text */
function drawQr(cv, text) {
  try {
    const m = qrMatrix(text), n = m.length + 8, k = cv.width / n, g = /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d'));
    g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.fillStyle = '#000';
    m.forEach((row, y) => row.forEach((on, x) => { if (on) g.fillRect(Math.floor((x + 4) * k), Math.floor((y + 4) * k), Math.ceil(k), Math.ceil(k)); }));
  } catch { cv.hidden = true; }
}
