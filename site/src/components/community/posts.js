// @ts-check
// The Posts tab: tease the next video. A post shows on your drop page and collects viewers' predictions; the best
// ones can go into that video's chat. Write one, edit it, close or reopen its comments, delete it.

import { h, $, fill, scrollPanel, confirmBox, say, why, busy, timeEl } from '../account/ui.js';

/** @param {HTMLElement} root @param {import('./community.js').Shared} S */
export function posts(root, S) {
  const { api } = S;
  const form = /** @type {HTMLFormElement} */ ($(root, 'form'));
  const title = /** @type {HTMLInputElement} */ ($(root, '#post-title')), body = /** @type {HTMLTextAreaElement} */ ($(root, '#post-body'));
  const open = /** @type {HTMLInputElement} */ ($(root, '#post-open')), saveBtn = /** @type {HTMLButtonElement} */ ($(root, '[data-save]'));
  const cancel = $(root, '[data-cancel]'), state = $(root, '[data-state]'), list = $(root, '[data-list]');
  /** @type {number | null} */ let editing = null;
  let base = '';
  const snap = () => JSON.stringify([title.value, body.value, open.checked, editing]);
  const dirty = () => snap() !== base;
  const said = (/** @type {string} */ kind, /** @type {string} */ text) => { state.dataset.kind = kind; state.textContent = text; };
  const count = () => { $(root, '[data-count]').textContent = `${body.value.length} of 1000`; };
  const mark = () => { $(root.closest('[data-face]') || root, '[data-dirty="posts"]').hidden = !dirty(); };
  const titleErr = (/** @type {string} */ msg) => { const e = $(root, '#post-title-err'); e.textContent = msg; e.hidden = !msg; if (msg) title.setAttribute('aria-invalid', 'true'); else title.removeAttribute('aria-invalid'); };

  function resetForm() {
    editing = null; form.reset(); open.checked = true; titleErr('');
    $(root, '[data-form-title]').textContent = 'New post'; saveBtn.textContent = 'Publish post'; cancel.hidden = true; count();
    base = snap(); mark();
  }
  /** @param {any} p */
  async function edit(p) {
    if (dirty() && !(await confirmBox({ title: 'Throw away your changes?', body: 'You have unsaved words in the post form.', yes: 'Throw away', no: 'Keep editing' }))) return;
    editing = p.id; title.value = p.title; body.value = p.body || ''; open.checked = !!p.open; count();
    $(root, '[data-form-title]').textContent = 'Edit post'; saveBtn.textContent = 'Save changes'; cancel.hidden = false; said('', '');
    base = snap(); mark();
    scrollPanel(form); title.focus({ preventScroll: true });
  }

  async function load() {
    try {
      await S.loadPosts();
      const ps = S.posts;
      if (!ps.length) { fill(list, h('p', {}, 'No posts yet. Write one above: it shows on your drop page and collects predictions for your next video.')); return; }
      fill(list, h('ul', { class: 'plist', 'aria-label': 'Your posts' }, ps.map((p) => h('li', { dataset: { post: String(p.id) } },
        h('div', { class: 'ptop' }, h('h3', {}, p.title), h('span', { class: p.open ? 'tag ink' : 'tag' }, p.open ? 'open' : 'closed')),
        p.body ? h('p', {}, p.body) : null,
        h('p', { class: 'small' }, 'Posted ', timeEl(p.created_at),
          p.comment_counts ? [' · ', h('button', { type: 'button', class: 'linkish', onclick: () => S.goQueue({ post: String(p.id), status: 'pending' }) },
            `${p.comment_counts.pending} pending, ${p.comment_counts.approved} approved`, h('span', { class: 'vh' }, ` comments on “${p.title}”`))] : null),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'pick edit', 'aria-label': `Edit “${p.title}”`, onclick: () => edit(p) }, 'Edit'),
          h('button', { type: 'button', class: 'pick', 'aria-label': `${p.open ? 'Close comments on' : 'Reopen comments on'} “${p.title}”`, onclick: (/** @type {Event} */ e) =>
            busy(/** @type {HTMLButtonElement} */ (e.currentTarget), 'Saving...', async () => {
              try { await api.updatePost(p.id, { title: p.title, body: p.body, open: !p.open }); say(S.status, p.open ? 'Comments closed.' : 'Comments reopened.'); await load(); /** @type {HTMLElement | null} */ (list.querySelector(`[data-post="${p.id}"] .edit`))?.focus(); }
              catch (err) { say(S.status, why(err), { kind: 'bad' }); }
            }) }, p.open ? 'Close comments' : 'Reopen comments'),
          h('button', { type: 'button', class: 'pick danger', 'aria-label': `Delete “${p.title}”`, onclick: async () => {
            if (!(await confirmBox({ title: `Delete “${p.title}”?`, body: 'The post goes from your drop page. Comments on it stay in your queue.', yes: 'Delete post' }))) return;
            try { await api.deletePost(p.id); say(S.status, 'Post deleted.'); await load(); title.focus(); } catch (err) { say(S.status, why(err), { kind: 'bad' }); }
          } }, 'Delete'))))));
    } catch (e) { fill(list, h('div', { class: 'note bad', role: 'alert' }, `Couldn't load your posts. ${why(e)} `, h('button', { type: 'button', class: 'pick', onclick: load }, 'Try again'))); }
  }

  body.addEventListener('input', count);
  title.addEventListener('input', () => { if (title.value.trim()) titleErr(''); });
  form.addEventListener('input', mark); form.addEventListener('change', mark);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!title.value.trim()) { titleErr('Give the post a title.'); title.focus(); return; }
    const was = editing, p = { title: title.value.trim(), body: body.value.trim(), open: open.checked };
    saveBtn.disabled = true; said('busy', was ? 'Saving...' : 'Publishing...');
    try {
      if (was) await api.updatePost(was, p); else await api.createPost(p);
      resetForm(); said('ok', was ? 'Changes saved.' : 'Post published.');
      await load();
    } catch (err) { said('bad', `Not saved: ${why(err)}`); } finally { saveBtn.disabled = false; }
  });
  cancel.addEventListener('click', async () => {
    if (dirty() && !(await confirmBox({ title: 'Throw away your changes?', body: 'Your edits to this post will be lost.', yes: 'Throw away', no: 'Keep editing' }))) return;
    const id = editing; resetForm(); said('', '');
    /** @type {HTMLElement | null} */ (list.querySelector(`[data-post="${id}"] .edit`))?.focus();
  });
  resetForm();
  return { open: load, dirty };
}
