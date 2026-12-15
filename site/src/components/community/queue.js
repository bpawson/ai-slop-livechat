// @ts-check
// The comment queue: everything viewers sent (drop page, Discord, YouTube, paste, webhook) waiting for a yes or a
// no. Filters live in the URL (?status=&source=&post=&unused=1&q=) so a view can be bookmarked. A decision is held
// here for 10 seconds (Undo just doesn't send it), then sent; anything still held is sent when the face goes or
// the tab is hidden. Keys: J/K move, X selects (Shift-X a range), A approve, R reject, Delete or # delete,
// U or Ctrl+Z undo, / search, Esc clears, ? lists them. On a touch screen, swipe a row (swipe.js). Viewer names and text only ever reach the page as text.

import { ApiError } from '../../lib/api.js';
import { swipe } from './swipe.js';
import { h, $, $$, fill, scrollPanel, announce, confirmBox, copyRow, say, why, timeEl, ago, plural } from '../account/ui.js';

export const SOURCES = /** @type {Record<string, string>} */ ({ dropbox: 'Drop page', discord: 'Discord', youtube: 'YouTube', paste: 'Paste or spreadsheet', webhook: 'Webhook' });
const STATUSES = ['pending', 'approved', 'rejected', 'all'];
const PAGE = 100, UNDO_MS = 10_000;
const VERB = /** @type {Record<string, string>} */ ({ approve: 'approved', reject: 'rejected', delete: 'deleted' });
const TO = /** @type {Record<string, string>} */ ({ approve: 'approved', reject: 'rejected' });

/** @typedef {{ id: number, name: string, text: string, status: string, source?: string, post_id?: number | null, created_at: number, used_at?: number | null, used_in_job?: string | null, mod_note?: string, can_block?: boolean, likes?: number | null }} Comment */
/** 1 -> "1 like", 1204 -> "1,204 likes"; null when its source doesn't count likes @param {Comment} c */
const likes = (c) => (c.likes == null ? null : `${c.likes.toLocaleString('en')} like${c.likes === 1 ? '' : 's'}`);
/** @typedef {{ ids: number[], action: string, snap: { index: number, c: Comment }[], done: boolean }} Op */

/**
 * @param {HTMLElement} root  the Comments panel
 * @param {import('./community.js').Shared} S
 */
export function queue(root, S) {
  const { api } = S;
  const f = readFilters();
  /** @type {Comment[]} */ let list = [];
  /** @type {any} */ let counts = null;
  let more = false, cursor = -1, anchor = -1, seq = 0, failed = false;
  const selected = new Set(/** @type {number[]} */ ([]));
  /** @type {Op[]} */ const ops = [];
  /** @type {{ id: number, name: string, text: string }[] | null} */ let pile = null;
  const body = $(root, '[data-list]'), bar = $(root, '[data-bar]');
  const q = /** @type {HTMLInputElement} */ ($(root, '#cq-q')), src = /** @type {HTMLSelectElement} */ ($(root, '#cq-source'));
  const post = /** @type {HTMLSelectElement} */ ($(root, '#cq-post')), unused = /** @type {HTMLInputElement} */ ($(root, '#cq-unused'));
  const all = /** @type {HTMLInputElement} */ ($(root, '#cq-all'));

  // ---- filters, in the URL
  function readFilters() {
    const p = new URLSearchParams(location.search);
    return { status: STATUSES.includes(p.get('status') || '') ? String(p.get('status')) : 'pending', source: SOURCES[p.get('source') || ''] ? String(p.get('source')) : '',
      post: /^\d+$/.test(p.get('post') || '') ? String(p.get('post')) : '', unused: p.get('unused') === '1', q: (p.get('q') || '').slice(0, 100) };
  }
  function writeFilters() {
    const p = new URLSearchParams(location.search);
    const set = (/** @type {string} */ k, /** @type {string} */ v) => (v ? p.set(k, v) : p.delete(k));
    set('status', f.status === 'pending' ? '' : f.status); set('source', f.source); set('post', f.post); set('unused', f.unused ? '1' : ''); set('q', f.q);
    S.setUrl(p);
  }
  function syncControls() {
    for (const b of $$(root, '[data-status]')) b.setAttribute('aria-pressed', String(b.dataset.status === f.status));
    src.value = f.source; unused.checked = f.unused; if (q.value !== f.q) q.value = f.q;
    if ([...post.options].some((o) => o.value === f.post)) post.value = f.post;
    $(root, '[data-clear]').hidden = !(f.source || f.post || f.unused || f.q);
  }
  /** @param {Partial<typeof f>} patch */
  function setFilter(patch) {
    const statusChanged = patch.status && patch.status !== f.status;
    Object.assign(f, patch);
    writeFilters(); syncControls();
    if (statusChanged) fillPosts();
    if ('q' in patch && Object.keys(patch).length === 1) { draw(); return; }
    load();
  }
  function fillPosts() {
    const n = (/** @type {any} */ p) => { const c = p.comment_counts; if (!c) return ''; const v = f.status === 'all' ? (c.pending || 0) + (c.approved || 0) + (c.rejected || 0) : c[f.status] ?? 0; return ` (${v} ${f.status === 'all' ? 'total' : f.status})`; };
    fill(post, h('option', { value: '' }, 'All posts'), S.posts.map((p) => h('option', { value: String(p.id) }, `${p.title}${n(p)}`)),
      f.post && !S.posts.some((p) => String(p.id) === f.post) ? h('option', { value: f.post }, `Post ${f.post}`) : null);
    post.value = f.post;
  }
  function fillSources() {
    const by = S.integrations?.comment_counts_by_source;
    if (by) for (const o of src.options) if (o.value) o.textContent = `${SOURCES[o.value]} (${by[o.value] ?? 0} total)`;
  }

  // ---- data
  /** @param {{ more?: boolean }} [o] */
  async function load({ more: next = false } = {}) {
    await flush();
    const mine = ++seq, btn = /** @type {HTMLButtonElement} */ ($(root, '[data-more]'));
    if (!next) { selected.clear(); cursor = -1; anchor = -1; fill(body, h('p', { class: 'small', role: 'status' }, 'Loading comments...')); }
    else { btn.disabled = true; btn.textContent = 'Loading...'; }
    try {
      /** @type {Record<string, string | number>} */ const extra = { limit: PAGE };
      if (f.post) extra.post_id = f.post;
      if (f.source) extra.source = f.source;
      if (f.unused) extra.unused = 1;
      if (next && list.length) extra.before_id = /** @type {Comment} */ (list.at(-1)).id;
      const r = await api.comments(f.status, extra);
      if (mine !== seq) return;
      const known = new Set(list.map((c) => c.id)), fresh = next ? r.comments.filter((/** @type {Comment} */ c) => !known.has(c.id)) : r.comments;
      list = next ? list.concat(fresh) : r.comments;
      more = r.comments.length >= PAGE && fresh.length > 0;
      failed = false;
      setCounts(r.counts);
      draw();
      if (next) announce(`Loaded ${plural(fresh.length, 'more comment')}. ${list.length} shown.`);
    } catch (e) {
      if (mine !== seq) return;
      failed = true; bar.hidden = true;
      if (e instanceof ApiError && (e.status === 404 || e.status === 405)) fill(body, h('p', { class: 'note' }, "The comment queue isn't on this server yet."));
      else fill(body, h('div', { class: 'note bad', role: 'alert' }, `Couldn't load your comments. ${why(e)} `, h('button', { type: 'button', class: 'pick', onclick: () => load() }, 'Try again')));
    } finally { btn.disabled = false; btn.textContent = 'Load more'; }
  }
  async function refreshCounts() { try { setCounts((await api.comments('pending', { limit: 1 })).counts); } catch { /* not there */ } }

  /** @param {any} c */
  function setCounts(c) {
    if (!c) return;
    counts = { ...c };
    const total = (c.pending || 0) + (c.approved || 0) + (c.rejected || 0);
    for (const k of STATUSES) { const el = root.querySelector(`[data-count="${k}"]`); if (el) el.textContent = String(k === 'all' ? total : c[k] ?? ''); }
    $(root, '[data-unused-n]').textContent = c.approved_unused != null ? `(${c.approved_unused})` : '';
    S.setPending(c.pending || 0);
    const used = c.approved != null && c.approved_unused != null ? Math.max(0, c.approved - c.approved_unused) : null;
    $(root, '[data-review]').textContent = String(c.pending || 0);
    stack($(root, '[data-review-stack]'), c.pending || 0); stack($(root, '[data-used-stack]'), used || 0);
    $(root, '[data-used]').textContent = used == null ? '–' : String(used);
    $(root, '[data-pile-n]').textContent = String(c.approved_unused ?? 0);
    $(root, '[data-stats]').hidden = !total;
    if (pile === null || pile.length < Math.min(3, c.approved_unused || 0)) loadPile();
    else drawPile();
  }

  /** A stack of bricks, one per comment, up to 40 (then the rest as a number). @param {HTMLElement} el @param {number} n */
  const stack = (el, n) => fill(el, Array.from({ length: Math.min(n, 40) }, () => h('i')), n > 40 ? h('b', {}, `+${n - 40}`) : null);

  // the next-video pile: approved comments not used in a video yet, as the chat lines they'll become
  async function loadPile() {
    try {
      const r = await api.comments('approved', { unused: 1, limit: 30 });
      pile = r.comments.filter((/** @type {Comment} */ c) => !c.used_at).map((/** @type {Comment} */ { id, name, text }) => ({ id, name, text }));
    } catch { pile = []; }
    drawPile();
  }
  function drawPile() {
    const lines = (pile || []).slice(0, 3);
    fill($(root, '[data-pile-lines]'), lines.length ? lines.map((c) => h('li', {}, h('b', {}, `${c.name} ✅`), ` ${c.text}`)) : h('li', { class: 'empty' }, 'Approve a comment and it lands here.'));
  }

  // ---- the list
  const matches = (/** @type {Comment} */ c) => { const s = f.q.toLowerCase(); return !s || c.name.toLowerCase().includes(s) || c.text.toLowerCase().includes(s); };
  const visible = () => list.filter(matches);
  const postTitle = (/** @type {number | null | undefined} */ id) => S.posts.find((p) => p.id === id)?.title;
  const statusTotal = () => !counts ? null : f.status === 'all' ? (counts.pending || 0) + (counts.approved || 0) + (counts.rejected || 0) : counts[f.status];

  /** @param {Comment} c */
  const label = (c) => [c.name, `via ${SOURCES[c.source || 'dropbox'] || c.source}`, likes(c), f.status === 'all' || c.status !== f.status ? c.status : '',
    c.used_at ? 'used in a video' : '', c.mod_note || '', ago(c.created_at)].filter(Boolean).join(', ') + `: ${c.text}`;

  /** @param {Comment} c @param {number} i */
  function row(c, i) {
    const box = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: selected.has(c.id), 'aria-label': `Select the comment from ${c.name}`,
      onclick: (/** @type {MouseEvent} */ e) => toggle(c.id, box.checked, e.shiftKey) }));
    const act = (/** @type {string} */ a, /** @type {string} */ text, cls = 'pick') => h('button', { type: 'button', class: cls, 'aria-label': `${text} the comment from ${c.name}`, onclick: () => decide([c.id], a) }, text);
    return h('li', { class: selected.has(c.id) ? 'row-c sel' : 'row-c', dataset: { id: String(c.id) }, tabindex: i === Math.max(cursor, 0) ? '0' : '-1', 'aria-label': label(c),
      onfocusin: () => { if (cursor !== i) setCursor(i, false); } },
    h('label', { class: 'sel-box' }, box),
    h('div', { class: 'main' },
      h('p', { class: 'meta' }, h('b', {}, c.name), h('span', { class: 'tag' }, SOURCES[c.source || 'dropbox'] || c.source), c.likes == null ? null : h('span', { class: 'tag' }, likes(c)),
        c.status !== 'pending' ? h('span', { class: 'tag ink' }, c.status) : null, c.used_at ? h('span', { class: 'tag', title: c.used_in_job ? `Used in ${c.used_in_job}` : null }, 'used') : null,
        c.mod_note ? h('span', { class: 'tag' }, c.mod_note) : null),
      h('p', { class: 'txt' }, c.text),
      h('p', { class: 'sub' }, timeEl(c.created_at), c.post_id ? ` on “${postTitle(c.post_id) || 'a post'}”` : ', general')),
    h('div', { class: 'acts' },
      c.status !== 'approved' ? act('approve', 'Approve', 'go') : null, c.status !== 'rejected' ? act('reject', 'Reject') : null, act('delete', 'Delete', 'pick danger'),
      c.can_block ? h('button', { type: 'button', class: 'pick', title: 'Their pending comments are rejected and new ones are dropped', 'aria-label': `Block ${c.name}`, onclick: () => block(c) }, 'Block') : null));
  }

  function empty() {
    const go = (/** @type {Partial<typeof f>} */ p, /** @type {string} */ t) => h('button', { type: 'button', class: 'pick', onclick: () => setFilter(p) }, t);
    if (f.q && list.length) return [h('p', {}, `No loaded comments match “${f.q}”. ${more ? 'Search only looks at the comments loaded so far: load more, or use the filters.' : "Try a shorter word, or a viewer's name."}`), go({ q: '' }, 'Clear search')];
    if (f.source) return [h('p', {}, `No ${f.status === 'all' ? '' : `${f.status} `}comments from ${SOURCES[f.source]}.`), f.source === 'dropbox' ? S.goButton('profile', 'Your drop page') : S.goButton('integrations', 'Open Integrations')];
    if (f.post || f.unused) return [h('p', {}, f.post ? 'No comments on this post with these filters yet.' : 'No unused comments here: every approved one in this view is already in a video.'), go({ source: '', post: '', unused: false, q: '' }, 'Clear filters')];
    if (f.status === 'pending') {
      const caught = counts && (counts.approved || counts.rejected);
      return [h('p', {}, h('b', {}, caught ? 'All caught up.' : 'No comments yet.'), ' Put your drop page link in video descriptions and socials to get more.'),
        S.dropUrl ? copyRow(S.dropUrl, 'Your drop page link', 'drop page link') : S.goButton('profile', 'Set up your drop page'),
        counts?.approved ? go({ status: 'approved' }, `See ${plural(counts.approved, 'approved comment')}`) : null];
    }
    if (f.status === 'approved') return [h('p', {}, 'Nothing approved yet. Approve pending comments and they show up here, ready for your next chat.'), go({ status: 'pending' }, 'Review pending')];
    if (f.status === 'rejected') return [h('p', {}, 'No rejected comments. Rejected ones stay here for 30 days, then they’re deleted.')];
    return [h('p', {}, 'No comments yet. Share your drop page or connect an integration to get some.'), S.goButton('integrations', 'Integrations')];
  }

  function draw() {
    if (failed) return;
    const vis = visible(), ids = new Set(vis.map((c) => c.id));
    for (const id of selected) if (!ids.has(id)) selected.delete(id);
    bar.hidden = !vis.length;
    $(root, '[data-more]').hidden = !more;
    if (!vis.length) { fill(body, h('div', { class: 'empty stack' }, empty())); drawSelection(); return; }
    if (cursor >= vis.length) cursor = vis.length - 1;
    fill(body, h('ul', { class: 'clist', 'aria-label': `${f.status[0].toUpperCase()}${f.status.slice(1)} comments` }, vis.map(row)));
    drawSelection();
  }
  const rows = () => $$(body, '.clist > li');

  /** @param {number} i @param {boolean} focus */
  function setCursor(i, focus) {
    const r = rows();
    if (!r.length) return;
    cursor = Math.max(0, Math.min(r.length - 1, i));
    r.forEach((el, k) => { el.tabIndex = k === cursor ? 0 : -1; el.classList.toggle('cur', k === cursor); });
    if (focus) { r[cursor].focus({ preventScroll: true }); scrollPanel(r[cursor], { nearest: true }); }
  }
  /** @param {number} id @param {boolean} on @param {boolean} range */
  function toggle(id, on, range) {
    const vis = visible(), i = vis.findIndex((c) => c.id === id);
    if (range && anchor >= 0 && anchor < vis.length) {
      const [a, b] = [Math.min(anchor, i), Math.max(anchor, i)];
      for (let k = a; k <= b; k++) { if (on) selected.add(vis[k].id); else selected.delete(vis[k].id); }
      announce(`${b - a + 1} comments ${on ? 'selected' : 'unselected'}. ${selected.size} selected.`);
    } else if (on) selected.add(id); else selected.delete(id);
    anchor = cursor = i;
    drawSelection();
  }
  function clearSelection() { if (!selected.size) return; selected.clear(); drawSelection(); announce('Selection cleared.'); }
  function drawSelection() {
    const vis = visible(), n = selected.size;
    all.checked = n > 0 && n === vis.length; all.indeterminate = n > 0 && n < vis.length;
    $(root, '[data-all-label]').textContent = n ? `${n} of ${vis.length} selected` : `Select all ${vis.length}`;
    $(root, '[data-bulk]').hidden = !n;
    const st = new Set(list.filter((c) => selected.has(c.id)).map((c) => c.status));
    $(root, '[data-act="approve"]').hidden = st.size === 1 && st.has('approved');
    $(root, '[data-act="reject"]').hidden = st.size === 1 && st.has('rejected');
    const r = rows(), cur = Math.min(Math.max(cursor, 0), r.length - 1);
    r.forEach((el, k) => {
      const id = +(el.dataset.id || 0), on = selected.has(id), c = list.find((x) => x.id === id);
      el.classList.toggle('sel', on); /** @type {HTMLInputElement} */ (el.querySelector('input')).checked = on;
      if (c) el.setAttribute('aria-label', label(c) + (on ? ' (selected)' : ''));
      el.tabIndex = k === cur ? 0 : -1; el.classList.toggle('cur', cursor >= 0 && k === cur);
    });
    const total = statusTotal();
    $(root, '[data-shown]').textContent = f.q ? `${vis.length} of ${list.length} loaded match` : !(f.source || f.post || f.unused) && total != null && total > list.length ? `Showing ${list.length} of ${total}` : plural(vis.length, 'comment');
  }

  // ---- decisions, held for Undo
  /** @param {number[]} ids @param {string} action */
  function decide(ids, action) {
    ids = ids.filter((id) => { const c = list.find((x) => x.id === id); return c && (action === 'delete' || c.status !== TO[action]); });
    if (!ids.length) { announce(`Already ${VERB[action]}.`); return; }
    const vis = visible(), at = Math.min(...ids.map((id) => vis.findIndex((c) => c.id === id)).filter((i) => i >= 0), Math.max(cursor, 0));
    const hadFocus = !!document.activeElement?.closest?.('.clist, [data-bar]');
    /** @type {Op} */ const op = { ids, action, done: false,
      snap: ids.map((id) => { const index = list.findIndex((c) => c.id === id); return { index, c: { ...list[index] } }; }).sort((a, b) => a.index - b.index) };
    local(op, +1);
    ops.push(op);
    draw();
    const left = visible().length;
    if (left) { if (hadFocus) setCursor(Math.min(at, left - 1), true); else setCursor(Math.min(at, left - 1), false); }
    else if (hadFocus) /** @type {HTMLElement | null} */ (root.querySelector('[data-status][aria-pressed="true"]'))?.focus();
    const msg = `${ids.length === 1 ? `Comment from ${op.snap[0].c.name}` : `${ids.length} comments`} ${VERB[action]}.`;
    say(S.status, msg, { ms: UNDO_MS, undo: () => undo(op), onGone: () => commit(op) });
    announce(`${msg} Press U or Control+Z to undo.`);
  }
  /** Moves the comments locally (dir +1) or puts them back (dir -1). @param {Op} op @param {number} dir */
  function local(op, dir) {
    const c = counts || { pending: 0, approved: 0, rejected: 0, approved_unused: 0 }, to = TO[op.action];
    for (const { c: old } of op.snap) {
      const free = (/** @type {string} */ s) => (s === 'approved' && !old.used_at ? 1 : 0);
      c[old.status] = (c[old.status] || 0) - dir; c.approved_unused = (c.approved_unused || 0) - dir * free(old.status);
      if (to) { c[to] = (c[to] || 0) + dir; c.approved_unused += dir * free(to); }
      if (pile && !old.used_at) {
        const joins = to === 'approved' && old.status !== 'approved', leaves = old.status === 'approved' && to !== 'approved';
        if ((dir > 0 && joins) || (dir < 0 && leaves)) pile = [{ id: old.id, name: old.name, text: old.text }, ...pile.filter((x) => x.id !== old.id)];
        if ((dir > 0 && leaves) || (dir < 0 && joins)) pile = pile.filter((x) => x.id !== old.id);
      }
    }
    const set = new Set(op.ids);
    if (dir > 0) {
      const stays = op.action !== 'delete' && f.status === 'all';
      list = list.flatMap((x) => (!set.has(x.id) ? [x] : stays ? [{ ...x, status: to }] : []));
      op.ids.forEach((id) => selected.delete(id));
    } else {
      list = list.filter((x) => !set.has(x.id));
      for (const { index, c: old } of op.snap) list.splice(Math.min(index, list.length), 0, old);
    }
    setCounts(c);
  }
  /** @param {Op} op */
  async function commit(op) {
    if (op.done) return;
    op.done = true; ops.splice(ops.indexOf(op), 1);
    try { await api.decideComments(op.ids, /** @type {any} */ (op.action)); } catch (e) {
      local(op, -1); draw();
      say(S.status, `Couldn't ${op.action} ${plural(op.ids.length, 'comment')}: ${why(e)}. They're back in the list.`, { kind: 'bad', ms: 8000 });
    }
  }
  /** @param {Op} [op] */
  function undo(op = ops.at(-1)) {
    if (!op || op.done) { announce('Nothing to undo.'); return; }
    op.done = true; ops.splice(ops.indexOf(op), 1);
    local(op, -1); draw();
    S.status.hidden = true;
    const i = visible().findIndex((c) => c.id === op.snap[0].c.id);
    if (i >= 0) setCursor(i, true);
    announce(`Undone: ${plural(op.ids.length, 'comment')} back as ${op.snap[0].c.status}.`);
  }
  const flush = () => Promise.all(ops.slice().map(commit));

  /** @param {Comment} c */
  async function block(c) {
    const ok = await confirmBox({ title: `Block ${c.name}?`, yes: 'Block',
      body: `Their pending comments are rejected and anything they send later through ${SOURCES[c.source || ''] || c.source} is dropped quietly. You can unblock everyone from Integrations.` });
    if (!ok) return;
    try { const r = await api.blockAuthors([c.id]); say(S.status, `Blocked ${c.name}. ${plural(r.rejected, 'pending comment')} rejected.`); await load(); }
    catch (e) { say(S.status, `Couldn't block: ${why(e)}`, { kind: 'bad' }); }
  }

  // ---- keys and swipes
  const typing = (/** @type {any} */ t) => t instanceof HTMLElement && (t.isContentEditable || /^(TEXTAREA|SELECT)$/.test(t.tagName) || (t.tagName === 'INPUT' && !/^(checkbox|radio|button|submit)$/.test(/** @type {HTMLInputElement} */ (t).type)));
  /** @param {KeyboardEvent} e */
  function onKey(e) {
    if (root.hidden || document.querySelector('dialog[open]') || e.defaultPrevented || e.altKey || typing(e.target)) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') { if (ops.length) { e.preventDefault(); undo(); } return; }
    if (e.ctrlKey || e.metaKey || !S.keysOn()) return;
    if (e.key === '?') { e.preventDefault(); S.openKeys(); return; }
    const r = rows(), inRow = /** @type {Element} */ (e.target).closest?.('.clist > li'), cur = cursor >= 0 ? cursor : 0;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const fire = (/** @type {string} */ a) => {
      const ids = selected.size ? [...selected] : r[cur] ? [+(r[cur].dataset.id || 0)] : [];
      if (ids.length) decide(ids, a); else announce('Nothing to act on. J and K move to a comment, X selects it.');
    };
    if (k === 'j' || (k === 'ArrowDown' && inRow)) { e.preventDefault(); if (r.length) setCursor(cursor < 0 ? 0 : cur + 1, true); }
    else if (k === 'k' || (k === 'ArrowUp' && inRow)) { e.preventDefault(); if (r.length) setCursor(cur - 1, true); }
    else if ((k === 'Home' || k === 'End') && inRow) { e.preventDefault(); setCursor(k === 'Home' ? 0 : r.length - 1, true); }
    else if (k === 'x' || (k === ' ' && e.target === inRow)) {
      if (!r.length) return;
      e.preventDefault();
      const id = +(r[cur].dataset.id || 0), on = !selected.has(id);
      toggle(id, on, e.shiftKey);
      if (!e.shiftKey) announce(`${on ? 'Selected' : 'Unselected'}. ${selected.size} selected.`);
      setCursor(cur, true);
    } else if (k === 'a') { e.preventDefault(); fire('approve'); }
    else if (k === 'r') { e.preventDefault(); fire('reject'); }
    else if (k === 'Delete' || k === '#') { e.preventDefault(); fire('delete'); }
    else if (k === 'u') { e.preventDefault(); undo(); }
    else if (k === '/') { e.preventDefault(); q.focus(); q.select(); }
    else if (k === 'Escape' && selected.size) { e.preventDefault(); clearSelection(); }
  }
  // ---- wiring
  syncControls();
  for (const b of $$(root, '[data-status]')) b.addEventListener('click', () => setFilter({ status: b.dataset.status }));
  src.addEventListener('change', () => setFilter({ source: src.value }));
  post.addEventListener('change', () => setFilter({ post: post.value }));
  unused.addEventListener('change', () => setFilter({ unused: unused.checked }));
  let qt = 0;
  q.addEventListener('input', () => { clearTimeout(qt); qt = window.setTimeout(() => { f.q = q.value.trim(); writeFilters(); syncControls(); selected.clear(); draw(); }, 180); });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && q.value) { e.preventDefault(); e.stopPropagation(); q.value = ''; q.dispatchEvent(new Event('input')); }
    if (e.key === 'Enter') { e.preventDefault(); setCursor(0, true); }
  });
  $(root, '[data-clear]').addEventListener('click', () => { q.value = ''; setFilter({ source: '', post: '', unused: false, q: '' }); q.focus(); });
  all.addEventListener('change', () => { const vis = visible(); selected.clear(); if (all.checked) vis.forEach((c) => selected.add(c.id)); drawSelection(); announce(all.checked ? `All ${plural(vis.length, 'comment')} shown selected.` : 'Selection cleared.'); });
  $(root, '[data-unselect]').addEventListener('click', () => { clearSelection(); all.focus(); });
  for (const b of $$(root, '[data-act]')) b.addEventListener('click', () => decide([...selected], String(b.dataset.act)));
  $(root, '[data-more]').addEventListener('click', () => load({ more: true }));
  $(root, '[data-pile]').addEventListener('click', () => { setFilter({ status: 'approved', unused: true }); announce('Showing approved comments not used in a video yet.'); });
  swipe(body, (id) => list.find((x) => x.id === id)?.status, (id, action) => decide([id], action));
  document.addEventListener('keydown', onKey);
  const hidden = () => { if (document.visibilityState === 'hidden') flush(); };
  document.addEventListener('visibilitychange', hidden);
  addEventListener('pagehide', flush);

  return {
    open: () => { fillPosts(); fillSources(); load(); },
    postsChanged: fillPosts, sourcesChanged: fillSources, refreshCounts,
    /** Opens the queue with these filters (from Posts, Integrations). @param {Partial<typeof f>} patch */
    show: (patch) => { Object.assign(f, { source: '', post: '', unused: false, q: '', ...patch }); writeFilters(); syncControls(); fillPosts(); },
    stop: () => { flush(); document.removeEventListener('keydown', onKey); document.removeEventListener('visibilitychange', hidden); removeEventListener('pagehide', flush); },
  };
}
