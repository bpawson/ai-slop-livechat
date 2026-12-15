// @ts-check
// Step 2, your own crowds (where the account's limits allow them): the list, Edit on each, and "Make your own crowd": a name, the small
// text under the label, which crowd it starts from, a colour, how it talks, up to eight rules and its filler.

import { S, emit, persist } from './store.js';
import { $, h, note, errText, confirmIt, group } from './ui.js';
import { LOCKED } from './words.js';

/** @param {HTMLElement} root @param {{ pick: (name: string, custom: number | null) => void, reload: () => Promise<void> }} o */
export function customCrowds(root, { pick, reload }) {
  const own = $('[data-own]', root);
  const dlg = /** @type {HTMLDialogElement} */ ($('[data-crowd-dialog]', root));
  const form = /** @type {HTMLFormElement} */ ($('form', dlg));
  const err = $('[data-cd-error]', dlg);
  /** @type {any} */ let editing = null;

  function paint() {
    const list = S.styles.custom || [], canMake = S.styles.can_create_custom;
    const limit = S.styles.custom_limit, full = typeof limit === 'number' && list.length >= limit;
    own.hidden = !S.me;
    $('[data-own-list]', own).replaceChildren(...list.map((/** @type {any} */ c) => h('li', null,
      h('label.mk-opt', null, h('input', { type: 'radio', name: group('mk-crowd'), value: c.base, checked: S.style.custom_id === c.id, onchange: () => pick(c.base, c.id) }),
        h('span', null, h('b', null, c.name), ` based on ${S.styles.presets.find((p) => p.name === c.base)?.label || c.base}`)),
      h('button.mk-btn.sm', { type: 'button', 'aria-label': `Edit ${c.name}`, onclick: () => open(c) }, 'Edit'))));
    $('[data-own-actions]', own).replaceChildren(canMake
      ? h('button.mk-btn', { type: 'button', disabled: full, onclick: () => open(null) }, full ? `You can have ${limit}` : 'Make your own crowd')
      : h('span.small', null, `Writing your own crowd comes ${LOCKED}: `, h('a', { href: '/pricing/' }, 'see Pricing'), '.'));
  }

  /** @param {any} c */
  function open(c) {
    editing = c;
    const f = /** @type {any} */ (form.elements);
    $('h2', dlg).textContent = c ? `Edit ${c.name}` : 'Make your own crowd';
    f.base.replaceChildren(...S.styles.presets.filter((p) => p.allowed !== false).map((p) => h('option', { value: p.name }, p.label)));
    f.name.value = c?.name || ''; f.label.value = c?.label || ''; f.base.value = c?.base || S.style.name;
    f.accent.value = c?.accent || '#f5c400'; f.voice.value = c?.voice || '';
    f.rules.value = (c?.rules || []).join('\n'); f.filler.value = (c?.filler || []).join(', ');
    $('[data-cd-delete]', dlg).hidden = !c;
    err.hidden = true;
    dlg.showModal();
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = /** @type {any} */ (form.elements);
    const body = { name: f.name.value.trim(), label: f.label.value.trim(), base: f.base.value, accent: f.accent.value, voice: f.voice.value.trim(),
      rules: f.rules.value.split('\n').map((/** @type {string} */ x) => x.trim()).filter(Boolean).slice(0, 8),
      filler: f.filler.value.split(',').map((/** @type {string} */ x) => x.trim()).filter(Boolean).slice(0, 40) };
    if (body.voice.length < 10) { err.hidden = false; err.textContent = 'Say how it talks in at least 10 characters.'; f.voice.focus(); return; }
    try {
      const saved = editing ? await S.api.updateCustomStyle(editing.id, body) : await S.api.createCustomStyle(body);
      dlg.close();
      await reload();
      S.style = { name: saved.base, custom_id: saved.id }; persist(); emit('style');
      note(`${saved.name} is saved and picked.`);
    } catch (x) { err.hidden = false; err.textContent = errText(x); }
  });
  $('[data-cd-delete]', dlg).addEventListener('click', async () => {
    if (!editing || !(await confirmIt(`Delete ${editing.name}?`, 'Chats already written with it stay as they are.', 'Delete it'))) return;
    try {
      await S.api.deleteCustomStyle(editing.id);
      if (S.style.custom_id === editing.id) { S.style = { name: editing.base, custom_id: null }; persist(); }
      dlg.close(); await reload(); emit('style');
      note(`${editing.name} is deleted.`);
    } catch (x) { err.hidden = false; err.textContent = errText(x); }
  });
  $('[data-cd-cancel]', dlg).addEventListener('click', () => dlg.close());
  return { paint };
}
