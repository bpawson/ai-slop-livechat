// @ts-check
// The Drop page tab: the link viewers leave comments at, and its settings (handle, name, bio, avatar, open or
// closed, whether approved comments show). Unsaved edits are kept when you look at another tab, and asked about
// before the page goes.

import { ApiError } from '../../lib/api.js';
import { $, why, copyButton } from '../account/ui.js';

/** @param {HTMLElement} root @param {import('./community.js').Shared} S */
export function dropPage(root, S) {
  const { api } = S;
  const form = /** @type {HTMLFormElement} */ ($(root, 'form'));
  const f = (/** @type {string} */ id) => /** @type {HTMLInputElement} */ ($(root, `#pf-${id}`));
  const state = $(root, '[data-state]'), save = /** @type {HTMLButtonElement} */ ($(root, '[data-save]')), reset = $(root, '[data-reset]');
  /** @type {any} */ let profile, suggested = '';
  let base = '', loaded = false;
  const snap = () => JSON.stringify(['handle', 'name', 'bio', 'avatar', 'color'].map((k) => f(k).value).concat([String(f('open').checked), String(f('show').checked)]));
  const dirty = () => loaded && snap() !== base;
  const said = (/** @type {string} */ kind, /** @type {string} */ text) => { state.dataset.kind = kind; state.textContent = text; };
  const err = (/** @type {HTMLInputElement} */ input, /** @type {string} */ msg) => {
    const e = $(root, `#${input.id}-err`);
    e.textContent = msg; e.hidden = !msg;
    if (msg) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    return !msg;
  };
  const checkHandle = () => { const v = f('handle').value; return err(f('handle'), !v ? 'Pick a handle.' : v.length < 3 ? 'At least 3 characters.' : !/^[a-z0-9_-]+$/.test(v) ? 'Only lowercase letters, numbers, - and _.' : ''); };
  const checkAvatar = () => { const v = f('avatar').value.trim(); return err(f('avatar'), v && !/^https:\/\/[^\s]+\.[^\s]+/.test(v) ? 'Use a whole https:// image link, or leave it empty.' : ''); };
  const onDirty = () => { const d = dirty(); reset.hidden = !d; $(root.closest('[data-face]') || root, '[data-dirty="profile"]').hidden = !d; if (d) said('warn', 'Unsaved changes'); else if (state.dataset.kind === 'warn') said('', ''); };

  /** @param {any} p @param {string} [sug] */
  function fillForm(p, sug = '') {
    profile = p;
    f('handle').value = p?.handle || sug || ''; $(root, '[data-echo]').textContent = f('handle').value || 'handle';
    f('name').value = p?.display_name || ''; f('bio').value = p?.bio || ''; $(root, '[data-bio-count]').textContent = `${f('bio').value.length} of 300`;
    f('avatar').value = p?.avatar_url || ''; f('color').value = p?.avatar_color || '#f5c400';
    f('open').checked = p ? !!p.dropbox_open : true; f('show').checked = !!p?.show_comments;
    err(f('handle'), ''); err(f('avatar'), '');
    save.textContent = p ? 'Save changes' : 'Claim the handle and make the page';
    const url = p ? new URL(p.page_url || `/c/${p.handle}`, location.origin).href : '';
    $(root, '[data-link-card]').hidden = !p; $(root, '[data-view]').hidden = !p;
    if (p) {
      /** @type {HTMLInputElement} */ ($(root, '[data-link]')).value = url;
      /** @type {HTMLAnchorElement} */ ($(root, '[data-view]')).href = S.demo ? `/c/?h=${encodeURIComponent(p.handle)}&demo=1` : url;
      S.dropUrl = url;
    }
    base = snap(); loaded = true; onDirty();
  }

  const link = /** @type {HTMLInputElement} */ ($(root, '[data-link]'));
  $(root, '[data-copy-link]').replaceWith(copyButton(() => link.value, { label: 'Copy link', field: link, what: 'drop page link' }));
  f('bio').addEventListener('input', () => { $(root, '[data-bio-count]').textContent = `${f('bio').value.length} of 300`; });
  f('handle').addEventListener('input', () => {
    const el = f('handle'), clean = el.value.toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (el.value !== clean) el.value = clean;
    $(root, '[data-echo]').textContent = clean || 'handle';
    if (el.getAttribute('aria-invalid')) checkHandle();
  });
  f('handle').addEventListener('blur', checkHandle);
  f('avatar').addEventListener('blur', checkAvatar);
  f('avatar').addEventListener('input', () => { if (f('avatar').getAttribute('aria-invalid')) checkAvatar(); });
  form.addEventListener('input', onDirty); form.addEventListener('change', onDirty);
  reset.addEventListener('click', () => { fillForm(profile, suggested); said('', 'Changes discarded.'); f('handle').focus(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const okH = checkHandle(), okA = checkAvatar();
    if (!okH || !okA) { (okH ? f('avatar') : f('handle')).focus(); said('bad', 'Fix the marked field.'); return; }
    save.disabled = true; said('busy', 'Saving...');
    try {
      const r = await api.saveProfile({ handle: f('handle').value.trim(), display_name: f('name').value.trim(), bio: f('bio').value.trim(),
        avatar_url: f('avatar').value.trim() || null, avatar_color: f('color').value, dropbox_open: f('open').checked, show_comments: f('show').checked });
      fillForm(r.profile);
      said('ok', `Saved at ${new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}.`);
    } catch (ex) {
      const msg = why(ex);
      if (ex instanceof ApiError && (ex.status === 409 || /handle/i.test(msg))) { err(f('handle'), msg); f('handle').focus(); }
      else if (/avatar/i.test(msg)) { err(f('avatar'), msg); f('avatar').focus(); }
      said('bad', `Not saved: ${msg}`);
    } finally { save.disabled = false; }
  });

  return {
    dirty,
    async open() {
      if (dirty()) return; // keep unsaved edits when coming back to this tab
      try { const r = await api.profile(); suggested = r.suggested_handle || ''; fillForm(r.profile, suggested); }
      catch (e) { said('bad', e instanceof ApiError && e.status === 404 ? "The drop page isn't on this server yet." : `Couldn't load your drop page: ${why(e)}`); }
    },
  };
}
