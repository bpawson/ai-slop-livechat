// @ts-check
// The Videos tab: the one list of your videos (kept 30 days), each with its chats and its watch page. On a shelf,
// each video is a small cinder block as wide as it is long, with one slab on top for every chat made from it, a
// yellow tag when it has a watch page, a crack when it failed. Sort the shelf (the blocks slide to their new
// places) or search it; press a block for everything about it: open it in Make to restyle, export or publish it;
// open, copy or unpublish its watch page; delete it (its analysis and chats go; the video file never left your
// device); and the pinned comment for YouTube that names every real viewer in its chat. "Show as a list" shows the
// same videos as a table, sortable by any column. ?video=<id> opens one (from Account's usage).

import { ApiError } from '../../lib/api.js';
import { shoutout, SHOUT_HOW } from '../../lib/shoutout.js';
import { h, $, fill, confirmBox, copyButton, say, why, timeEl, mins, clock, plural, announce, scrollPanel, shoutField } from '../account/ui.js';
import { listSwitch } from '../account/phys.js';
import { reduced } from '../block/still.js';
import { blockWidth, sortVideos, matches } from '../account/amounts.js';

/** @typedef {{ key: string, label: string, num?: boolean, desc?: boolean, sort?: (j: any) => any, cell: (j: any, main?: boolean) => any, shelf?: string }} Col */

const MAX_SLABS = 6;
/** the shelf's sorts, in this order (the list sorts by every column) */
const SHELF = ['created', 'len', 'chats', 'min', 'title'];
/** @param {HTMLElement} root @param {import('./community.js').Shared} S */
export function videos(root, S) {
  const { api } = S;
  const host = $(root, '[data-list]');
  const sort = { key: 'created', dir: /** @type {'asc' | 'desc'} */ ('desc') };
  /** @type {any[]} */ let jobs = [];
  /** @type {Map<string, any[]>} */ let pages = new Map();
  /** @type {{ used: number, limit: any } | null} */ let pageUse = null;
  /** each video's pinned comment, read from its chat once: job id -> the comment (or why there isn't one) @type {Map<string, Promise<{ text: string, lines: number, more: number, n: number } | string>>} */
  const shouts = new Map();
  let pagesFailed = '', q = '', open = '';
  const done = (/** @type {any} */ j) => (j.generations || []).filter((/** @type {any} */ g) => g.status === 'done');
  const name = (/** @type {any} */ j) => j.title || j.id;
  const wanted = () => new URLSearchParams(location.search).get('video') || '';
  const lists = listSwitch(root, () => { if (jobs.length) draw(); });

  /** @param {any} p @param {any} j */
  async function unpublish(p, j) {
    const t = p.title || name(j);
    if (!(await confirmBox({ title: `Unpublish the watch page for “${t}”?`, yes: 'Unpublish', no: 'Keep it',
      body: "The link stops working for everyone right away. The chat isn't affected, and you can publish it again from Make." }))) return;
    try { await api.unpublish(p.slug); say(S.status, 'Watch page unpublished.'); await load(); } catch (e) { say(S.status, why(e), { kind: 'bad' }); }
  }
  /** The watch pages of one video: open, copy, unpublish. @param {any} j */
  const watchCell = (j) => {
    if (pagesFailed) return h('span', { class: 'small' }, '–');
    const list = pages.get(j.id) || [];
    if (!list.length) return h('span', { class: 'small' }, 'none');
    return list.map((p) => {
      const url = p.url || new URL(p.path || `/w/${p.slug}`, location.origin).href, t = p.title || name(j);
      return h('div', { class: 'wp' }, h('span', { class: 'small' }, `${p.message_count ?? 0} messages, updated `, timeEl(p.updated_at || p.created_at)),
        h('div', { class: 'row' },
          h('a', { class: 'pick', href: url, target: '_blank', rel: 'noopener' }, 'Open', h('span', { class: 'vh' }, ` the watch page for ${t} (new tab)`)),
          copyButton(() => url, { label: 'Copy link', what: 'watch page link' }),
          h('button', { type: 'button', class: 'pick danger', onclick: () => unpublish(p, j) }, 'Unpublish', h('span', { class: 'vh' }, ` the watch page for ${t}`))));
    });
  };
  /** @param {any} j */
  const working = (j) => j.status === 'queued' || j.status === 'analyzing' || j.state === 'generating';

  /** @type {Col[]} */
  const cols = [
    { key: 'title', label: 'Video', shelf: 'A to Z', sort: name, cell: (j) => [h('b', {}, name(j)), j.context ? h('div', { class: 'small' }, j.context) : null] },
    { key: 'len', label: 'Length', shelf: 'Longest', num: true, desc: true, sort: (j) => j.measured_s || j.declared_s || 0, cell: (j) => clock(j.measured_s || j.declared_s) },
    { key: 'state', label: 'Status', sort: (j) => j.state, cell: (j) => [h('span', { class: 'tag' }, String(j.state || '').replace('_', ' ')),
      j.error ? h('div', { class: 'small' }, j.error) : null,
      /paused/i.test(j.stage || '') && (j.status === 'queued' || j.state === 'generating') ? h('div', { class: 'small' }, 'waiting in line (busy), starts by itself') : null,
      j.waiting?.message ? h('div', { class: 'small' }, j.waiting.message) : null,
      j.expires_at && j.status === 'ready' ? h('div', { class: 'small' }, 'kept until ', timeEl(j.expires_at, { date: true })) : null] },
    { key: 'chats', label: 'Chats', shelf: 'Most chats', num: true, desc: true, sort: (j) => done(j).length, cell: (j) => { const d = done(j); return [String(d.length), d.length ? h('div', { class: 'small' }, [...new Set(d.map((/** @type {any} */ g) => g.style))].join(', ')) : null]; } },
    { key: 'min', label: 'Minutes', shelf: 'Most minutes', num: true, desc: true, sort: (j) => j.minutes_charged || 0, cell: (j) => mins(j.minutes_charged || 0) },
    { key: 'created', label: 'Made', shelf: 'Newest', desc: true, sort: (j) => j.created_at, cell: (j) => timeEl(j.created_at) },
    { key: 'watch', label: 'Watch page', desc: true, sort: (j) => (pages.get(j.id) || []).length, cell: watchCell },
    { key: 'acts', label: '', cell: (j, main = false) => {
      const canOpen = ['ready', 'queued', 'analyzing'].includes(j.status), canDel = !['queued', 'analyzing', 'purged'].includes(j.status) && j.state !== 'generating';
      return h('div', { class: 'row' },
        canOpen ? h('a', { class: main ? 'go' : 'pick', href: `/make/?job=${encodeURIComponent(j.id)}` }, 'Open in Make', h('span', { class: 'vh' }, `: ${name(j)}`)) : null,
        canDel ? h('button', { type: 'button', class: 'pick danger', 'aria-label': `Delete ${name(j)}`, onclick: async () => {
          if (!(await confirmBox({ title: `Delete “${name(j)}”?`, yes: 'Delete video', body: "Its analysis and every chat made from it are deleted now. This can't be undone. Your video file isn't touched (it never left your device)." }))) return;
          try { await api.deleteJob(j.id); say(S.status, 'Video deleted.'); open = ''; await load(); $(root, 'h2').focus(); } catch (e) { say(S.status, why(e), { kind: 'bad' }); }
        } }, 'Delete') : null);
    } },
  ];
  const col = (/** @type {string} */ k) => /** @type {Col} */ (cols.find((c) => c.key === k));
  /** @param {Col} c */
  const sortBy = (c) => {
    const on = c.key === sort.key;
    sort.dir = on ? (sort.dir === 'asc' ? 'desc' : 'asc') : c.desc ? 'desc' : 'asc'; sort.key = c.key;
    draw();
    /** @type {HTMLElement | null} */ (host.querySelector(`[data-k="${c.key}"]`))?.focus();
    announce(`Sorted by ${c.label}, ${sort.dir === 'asc' ? 'ascending' : 'descending'}.`);
  };
  const arrow = (/** @type {Col} */ c) => h('span', { 'aria-hidden': 'true' }, c.key === sort.key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : '');

  /** One video's block on the shelf: what it is, in words on it and under it; the slabs and the tag are drawing. @param {any} j */
  function block(j) {
    const d = done(j), wp = (pages.get(j.id) || []).length, len = j.measured_s || j.declared_s || 0, gone = j.expires_at ? (j.expires_at - Date.now() / 1000) / 86400 : Infinity;
    const st = j.status === 'failed' || j.state === 'failed' ? 'failed' : working(j) ? 'working' : j.status === 'purged' ? 'purged' : '';
    const facts = [clock(len), plural(d.length, 'chat'), wp ? plural(wp, 'watch page') : null, st === 'failed' ? 'failed' : st === 'working' ? 'being made' : st === 'purged' ? 'deleted' : null,
      j.status === 'ready' && gone < 3 ? `kept ${gone < 1 ? 'until today' : `${Math.ceil(gone)} more days`}` : null].filter(Boolean).join(', ');
    return h('li', { 'data-job': j.id, class: [st, j.status === 'ready' && gone < 3 ? 'fading' : ''].filter(Boolean).join(' ') || null },
      h('button', { type: 'button', class: 'vb', 'aria-expanded': String(open === j.id), 'aria-controls': 'video-open', dataset: { open: j.id },
        onclick: () => toggle(j.id) },
        h('span', { class: 'lift', 'aria-hidden': 'true' }, h('span', { class: 'stackw', style: { width: `${blockWidth(len)}px` } },
          wp ? h('span', { class: 'flag' }) : null,
          h('span', { class: 'slabs' }, st === 'working' ? h('i', { class: 'coming' }) : null, d.length > MAX_SLABS ? h('b', {}, `+${d.length - MAX_SLABS}`) : null, Array.from({ length: Math.min(MAX_SLABS, d.length) }, () => h('i'))),
          h('span', { class: 'cb' }, Array.from({ length: blockWidth(len) > 120 ? 3 : blockWidth(len) > 80 ? 2 : 1 }, () => h('i'))))),
        h('span', { class: 'vt' }, h('span', { class: 'vn' }, name(j)), h('span', { class: 'vf' }, facts))));
  }

  /**
   * The pinned comment for one video: from the chat its watch page plays (at the page's offset), else its newest
   * chat. Filled in when the chat has been read. @param {any} j
   */
  function shoutPart(j) {
    const d = done(j);
    if (!d.length) return null;
    const page = (pages.get(j.id) || [])[0], n = page?.generation || d.at(-1).n;
    const part = h('div', { class: 'vshout', 'aria-live': 'polite' }, h('p', { class: 'small' }, 'Reading the chat...'));
    if (!shouts.has(j.id)) shouts.set(j.id, api.chatJson(j.id, n).then((/** @type {any} */ chat) => ({ ...shoutout(chat, { offset: page?.offset_s || 0 }), n }), why));
    /** @type {Promise<any>} */ (shouts.get(j.id)).then((s) => {
      if (typeof s === 'string') return fill(part, h('p', { class: 'small' }, `Couldn't read the chat. ${s}`));
      if (!s.lines) return fill(part, h('p', { class: 'small' }, 'Nobody real is in this chat, so there is nothing to pin.'));
      fill(part, h('p', { class: 'small' }, `${plural(s.lines + s.more, 'real viewer comment')} in chat ${s.n}${page ? ', at the watch page\'s times' : ''}.`),
        shoutField(s.text, { id: 'video-shout', label: 'For under the video on YouTube', note: SHOUT_HOW }));
    });
    return h('section', { class: 'shoutc', 'aria-labelledby': 'video-shout-h' }, h('h4', { id: 'video-shout-h' }, 'The pinned comment'), part);
  }

  /** Everything about the open video, under the shelf. @param {any} j */
  const detail = (j) => h('section', { class: 'card vopen', id: 'video-open', 'aria-labelledby': 'video-open-h', onkeydown: (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Escape') { e.stopPropagation(); toggle(j.id); } } },
    h('div', { class: 'vhead' }, h('h3', { id: 'video-open-h', tabindex: '-1' }, name(j)), h('button', { type: 'button', class: 'pick', onclick: () => toggle(j.id) }, 'Close', h('span', { class: 'vh' }, ` ${name(j)}`))),
    j.context ? h('p', { class: 'small' }, j.context) : null,
    h('dl', { class: 'kv' }, cols.filter((c) => c.sort && c.key !== 'title').map((c) => [h('dt', {}, c.label), h('dd', {}, c.cell(j))])),
    col('acts').cell(j, true),
    shoutPart(j));

  /** @param {string} id */
  function toggle(id) {
    const was = open;
    open = open === id ? '' : id;
    draw();
    if (open) {
      const sec = host.querySelector('#video-open');
      if (sec) { scrollPanel(sec, { nearest: true }); /** @type {HTMLElement | null} */ (sec.querySelector('h3'))?.focus({ preventScroll: true }); }
    } else /** @type {HTMLElement | null} */ (host.querySelector(`[data-open="${CSS.escape(was)}"]`))?.focus();
  }

  /** The shelf, sliding each block from where it was to where it is now (FLIP), unless motion is less. @param {any[]} rows */
  function shelf(rows) {
    const before = new Map([...host.querySelectorAll('.shelf > li')].map((li) => [/** @type {HTMLElement} */ (li).dataset.job, li.getBoundingClientRect()]));
    const ul = h('ul', { class: 'shelf', 'aria-label': `Your videos, sorted by ${col(sort.key).label.toLowerCase()}` }, rows.map(block));
    return { ul, slide() {
      if (reduced() || !before.size) return;
      for (const li of /** @type {HTMLElement[]} */ ([...ul.children])) {
        const a = before.get(li.dataset.job), b = li.getBoundingClientRect();
        if (!a) { li.animate([{ transform: 'translateY(-24px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.3,1.4,.6,1)' }); continue; }
        const dx = a.left - b.left, dy = a.top - b.top;
        if (Math.abs(dx) + Math.abs(dy) > 1) li.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.25,1.2,.5,1)' });
      }
    } };
  }

  function draw() {
    const c = col(sort.key), want = wanted();
    const all = c.sort ? sortVideos(jobs, c.sort, sort.dir) : jobs, rows = q ? all.filter((j) => matches(j, q)) : all;
    const asList = root.dataset.view === 'list', openJob = jobs.find((j) => j.id === open);
    $(root, '[data-pages-used]').textContent = pagesFailed ? '' : pageUse ? (pageUse.limit === 'unlimited' ? `${pageUse.used} watch pages live.` : `${pageUse.used} of ${pageUse.limit} watch pages live.`) : '';
    const search = /** @type {HTMLInputElement} */ (h('input', { type: 'search', id: 'vq', value: q, autocomplete: 'off', spellcheck: 'false', placeholder: 'e.g. ranked',
      oninput: (/** @type {Event} */ e) => { q = /** @type {HTMLInputElement} */ (e.target).value; draw(); const f = /** @type {HTMLInputElement} */ ($(root, '#vq')); f.focus(); f.setSelectionRange(q.length, q.length); } }));
    const s = asList ? null : shelf(rows);
    fill(host,
      pagesFailed ? h('div', { class: 'note bad', role: 'alert' }, `Couldn't load your watch pages. ${pagesFailed} `, h('button', { type: 'button', class: 'pick', onclick: load }, 'Try again')) : null,
      h('div', { class: 'vbar' },
        h('div', { class: 'row', role: 'group', 'aria-label': 'Sort the videos' }, h('span', { class: 'lbl' }, 'Sort'),
          SHELF.map(col).map((x) => h('button', { type: 'button', class: 'pick', 'aria-pressed': String(x.key === sort.key), dataset: asList ? null : { k: x.key }, onclick: () => sortBy(x) }, x.shelf, arrow(x)))),
        h('div', { class: 'field vq' }, h('label', { for: 'vq' }, 'Search ', h('span', { class: 'hint' }, 'name, crowd or status')), search)),
      h('p', { class: 'small', role: 'status' }, q ? `${plural(rows.length, 'video')} of ${jobs.length} match “${q}”.` : `${plural(jobs.length, 'video')}.`),
      !rows.length ? h('p', {}, `No video matches “${q}”. `, h('button', { type: 'button', class: 'pick', onclick: () => { q = ''; draw(); } }, 'Clear the search')) : null,
      rows.length && s ? s.ul : null,
      rows.length && asList ? h('div', { class: 'tablewrap' }, h('table', { class: 't' },
        h('caption', { class: 'vh' }, `Your videos, sorted by ${c.label.toLowerCase()} ${sort.dir === 'asc' ? 'ascending' : 'descending'}`),
        h('thead', {}, h('tr', {}, cols.map((x) => {
          const on = x.key === sort.key;
          if (!x.sort) return h('th', { scope: 'col' }, h('span', { class: 'vh' }, 'Actions'));
          return h('th', { scope: 'col', class: x.num ? 'n' : null, 'aria-sort': on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : null },
            h('button', { type: 'button', class: 'sort', dataset: { k: x.key }, onclick: () => sortBy(x) }, x.label, arrow(x)));
        }))),
        h('tbody', {}, rows.map((j) => h('tr', { id: `video-${j.id}`, class: j.id === want ? 'wanted' : null }, cols.map((x) => h('td', { class: x.num ? 'n' : null }, x.cell(j)))))))) : null,
      !asList && openJob ? detail(openJob) : null);
    s?.slide();
    const row = want && host.querySelector(asList ? `#video-${CSS.escape(want)}` : `[data-job="${CSS.escape(want)}"]`);
    if (row) scrollPanel(row);
  }

  async function load() {
    fill(host, h('p', { class: 'small', role: 'status' }, 'Loading your videos...'));
    try {
      const [js, pg] = await Promise.all([api.listJobs(100), api.published().catch((/** @type {unknown} */ e) => e)]);
      jobs = js.jobs || [];
      pages = new Map(); pageUse = null; pagesFailed = ''; shouts.clear();
      if (pg instanceof Error) pagesFailed = pg instanceof ApiError && (pg.status === 404 || pg.status === 405) ? '' : why(pg);
      else {
        for (const p of pg.pages || []) pages.set(p.job_id, [...(pages.get(p.job_id) || []), p]);
        pageUse = { used: pg.used ?? (pg.pages || []).length, limit: pg.limit };
      }
      tools.hidden = !jobs.length; // nothing to show as a list, and the empty shelf has its own way to Make
      if (!jobs.length) {
        fill(host, h('div', { class: 'shelf empty', 'aria-hidden': 'true' }, h('span', { class: 'cb ghost' }, h('i'), h('i'))),
          h('p', {}, 'No videos yet. Pick a video in Make and the crowd reacts to it. '), h('a', { class: 'go', href: '/make/' }, 'Make your first chat'));
        return;
      }
      const want = wanted();
      if (want && jobs.some((j) => j.id === want) && !open) open = want;
      draw();
    } catch (e) { fill(host, h('div', { class: 'note bad', role: 'alert' }, `Couldn't load your videos. ${why(e)} `, h('button', { type: 'button', class: 'pick', onclick: load }, 'Try again'))); }
  }
  const tools = /** @type {HTMLElement} */ ($(root, '[data-lists]').parentElement);
  tools.hidden = true; // until the list says there's something on the shelf
  $(root, '[data-lists]').append(lists.el);
  return { open: load, stop: lists.stop };
}
